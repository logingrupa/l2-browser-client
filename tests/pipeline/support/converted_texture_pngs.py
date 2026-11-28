from world import material_texture_images


def forget_converted_texture_pngs():
    material_texture_images.converted_texture_pngs_by_object.clear()


def start_without_converted_texture_pngs(test_case):
    forget_converted_texture_pngs()
    test_case.addCleanup(forget_converted_texture_pngs)
