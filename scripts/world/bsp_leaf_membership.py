from typing import NamedTuple

from world.terrain_coordinates import f32

INDEX_NONE = -1
BACK_SIDE = 0
FRONT_SIDE = 1
ROOT_NODE_INDEX = 0


class PointLeaf(NamedTuple):
    leaf: int
    zone: int


class SolidityDisagreement(NamedTuple):
    point: tuple
    leaf: int
    zone: int
    point_check_outside: bool

    def to_record(self):
        return {'point': list(self.point), 'leaf': self.leaf, 'zone': self.zone, 'pointCheckOutside': self.point_check_outside}


def plane_dot(plane, point):
    return plane[0] * point[0] + plane[1] * point[1] + plane[2] * point[2] - plane[3]


def leaf_for_point(model, point):
    if not model.nodes:
        return PointLeaf(INDEX_NONE, 0)
    node = model.nodes[ROOT_NODE_INDEX]
    while True:
        side = FRONT_SIDE if f32(plane_dot(node.plane, point)) >= 0 else BACK_SIDE
        child = node.i_front if side == FRONT_SIDE else node.i_back
        if child == INDEX_NONE:
            return PointLeaf(node.i_leaf[side], node.i_zone[side])
        node = model.nodes[child]


def point_region_leaves(model, point):
    leaf = leaf_for_point(model, point).leaf
    return () if leaf == INDEX_NONE else (leaf,)

def box_center_and_extent(world_box):
    extent = tuple(f32(f32(world_box[3 + axis] - world_box[axis]) * 0.5) for axis in range(3))
    return tuple(f32(world_box[axis] + extent[axis]) for axis in range(3)), extent


def box_leaves(model, center, extent):
    leaves, pending = [], [ROOT_NODE_INDEX] if model.nodes else []
    while pending:
        node = model.nodes[pending.pop()]
        plane = node.plane
        push = f32(abs(f32(plane[1] * extent[1])) + abs(f32(plane[0] * extent[0])) + abs(f32(plane[2] * extent[2])))
        distance = f32(plane[0] * center[0] + plane[1] * center[1] + plane[2] * center[2] - plane[3])
        for side, child, reaches in ((BACK_SIDE, node.i_back, distance < push), (FRONT_SIDE, node.i_front, -distance < push)):
            if not reaches:
                continue
            if child != INDEX_NONE:
                pending.append(child)
            elif node.i_leaf[side] != INDEX_NONE:
                leaves.append(node.i_leaf[side])
    return tuple(leaves)


def zone_set_of_leaves(model, leaves):
    zone_set = 0
    for leaf in leaves:
        zone_set |= 1 << model.leaves[leaf][0]
    return zone_set


def is_csg_node(node, not_csg_node_flags):
    return node.num_vertices > 0 and not node.flags & not_csg_node_flags


def point_check_outside(model, point, not_csg_node_flags):
    outside = bool(model.root_outside)
    index = ROOT_NODE_INDEX if model.nodes else INDEX_NONE
    while index != INDEX_NONE:
        node = model.nodes[index]
        front = plane_dot(node.plane, point) > 0
        csg = is_csg_node(node, not_csg_node_flags)
        outside = (outside or csg) if front else (outside and not csg)
        index = node.i_front if front else node.i_back
    return outside


def model_sample_bounds(model):
    minimum, maximum, valid = model.bounds
    if valid:
        return tuple(minimum), tuple(maximum)
    if not model.points:
        return None
    return tuple(min(point[axis] for point in model.points) for axis in range(3)), tuple(max(point[axis] for point in model.points) for axis in range(3))


def sample_grid_points(bounds, cells_per_axis):
    minimum, maximum = bounds
    axes = [[minimum[axis] + (maximum[axis] - minimum[axis]) * (cell + 0.5) / cells_per_axis[axis] for cell in range(cells_per_axis[axis])]
            for axis in range(3)]
    return [(x, y, z) for x in axes[0] for y in axes[1] for z in axes[2]]


def solidity_disagreements(model, cells_per_axis, not_csg_node_flags):
    bounds = model_sample_bounds(model)
    disagreements = []
    for point in sample_grid_points(bounds, cells_per_axis) if bounds else []:
        located = leaf_for_point(model, point)
        outside = point_check_outside(model, point, not_csg_node_flags)
        if (located.leaf == INDEX_NONE) != (not outside):
            disagreements.append(SolidityDisagreement(point, located.leaf, located.zone, outside))
    return disagreements
