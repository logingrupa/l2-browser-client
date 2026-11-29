import type { WorldEntity } from "../../world/worldTypes";
import { resolveNativeWindowRectangles, type NativeWindowRectangle, type NativeWindowScreen } from "./nativeWindowAnchors";
import type { NativeWindowBoundEntity, NativeWindowFieldBinding } from "./nativeWindowFieldBindings";
import type { NativeWindowFont } from "./nativeWindowFonts";
import type { NativeWindowManifest, NativeWindowNode } from "./nativeWindowLayoutTree";
import type { NativeWindowMinimapSource, NativeWindowTextureResolution } from "./nativeWindowManifestLoader";
import { minimapControlType, renderMinimapControl, type RenderedMinimapControl } from "./minimapControl";
import { radarTextureMapBinding } from "./minimapRadarRouteRecipe";
import { placeNativeWindowElement } from "./nativeWindowPlacement";
import { renderTextBox, type RenderedTextBox } from "./nativeWindowTextBox";
import { zoneNameTextBoxBinding } from "./zoneNameTextBoxRecipe";

export const nativeWindowRenderedControlTypes: readonly string[] = ["Window", "Texture", "Button", "TextBox", minimapControlType];

export type NativeWindowBoundEntities = Readonly<Record<NativeWindowBoundEntity, WorldEntity | null>>;

export interface NativeWindowRenderInputs {
  readonly boundEntities: NativeWindowBoundEntities;
  readonly textures: ReadonlyMap<string, NativeWindowTextureResolution>;
  readonly fonts: ReadonlyMap<number, NativeWindowFont>;
  readonly fieldBindings: readonly NativeWindowFieldBinding[];
  readonly screen: NativeWindowScreen;
  readonly minimapSource: NativeWindowMinimapSource;
}

export interface NativeWindowControlGap { readonly controlName: string; readonly reason: string }

export interface RenderedNativeWindow {
  readonly element: HTMLElement;
  readonly gaps: readonly NativeWindowControlGap[];
  refresh(boundEntities: NativeWindowBoundEntities): void;
  layout(screen: NativeWindowScreen): void;
  dispose(): void;
}

const textureNotInCatalogReason = "texture-not-in-catalog";
const textBoxControlType = "TextBox";
const controlTypeUnsupportedPrefix = "control-type-unsupported:";
const adapterFieldAbsentPrefix = "adapter-field-absent:";
const bindingControlMissingPrefix = "binding-control-missing:";
const bindingControlAmbiguousPrefix = "binding-control-ambiguous:";
export const nativeWindowBoundValueAttribute = "data-native-bound-value";
export const nativeWindowBoundMaximumAttribute = "data-native-bound-maximum";
const noStaticTexture = { image: null, gap: null } as const;

interface RenderedControl {
  readonly node: NativeWindowNode;
  readonly parent: NativeWindowNode | null;
  readonly element: HTMLElement;
  rectangle: NativeWindowRectangle;
  readonly textureImage: HTMLImageElement | null;
  readonly staticGaps: readonly string[];
  readonly gauge: RenderedGauge | null;
  minimap: RenderedMinimapControl | null;
  readonly textBox: RenderedTextBox | null;
}

interface RenderedGaugeFill {
  readonly element: HTMLElement;
  readonly image: HTMLImageElement | null;
}

interface RenderedGauge {
  readonly binding: NativeWindowFieldBinding;
  readonly fill: RenderedGaugeFill | null;
  liveGap: string | null;
}

function textureImage(url: string): HTMLImageElement {
  const image = document.createElement("img");
  image.setAttribute("alt", "");
  image.setAttribute("src", url);
  return image;
}

function firstTextureGapOrImage(node: NativeWindowNode,
  textures: ReadonlyMap<string, NativeWindowTextureResolution>): { readonly image: HTMLImageElement | null; readonly gap: string | null } {
  const firstReference = node.textures[0];
  if (firstReference === undefined) return { image: null, gap: null };
  const resolution: NativeWindowTextureResolution = textures.get(firstReference) ?? { status: "gap", reason: textureNotInCatalogReason };
  if (resolution.status === "gap") return { image: null, gap: resolution.reason };
  return { image: textureImage(resolution.url), gap: null };
}

function uniqueBindingNodes(root: NativeWindowNode, bindings: readonly NativeWindowFieldBinding[]): {
  readonly bindingByNode: ReadonlyMap<NativeWindowNode, NativeWindowFieldBinding>; readonly unplacedBindingGaps: readonly string[] } {
  const nodesByName = new Map<string, NativeWindowNode[]>();
  const pending = [root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    nodesByName.set(node.name, [...(nodesByName.get(node.name) ?? []), node]);
    pending.push(...node.children);
  }
  const bindingByNode = new Map<NativeWindowNode, NativeWindowFieldBinding>();
  const unplacedBindingGaps: string[] = [];
  for (const binding of bindings) {
    const candidates = nodesByName.get(binding.controlName) ?? [];
    if (candidates.length === 1) bindingByNode.set(candidates[0]!, binding);
    else unplacedBindingGaps.push((candidates.length === 0 ? bindingControlMissingPrefix : bindingControlAmbiguousPrefix) + binding.controlName);
  }
  return { bindingByNode, unplacedBindingGaps };
}

function gaugeFor(binding: NativeWindowFieldBinding,
  textures: ReadonlyMap<string, NativeWindowTextureResolution>): { readonly gauge: RenderedGauge | null; readonly gaps: readonly string[] } {
  if (binding.gapReason !== null) return { gauge: null, gaps: [binding.gapReason] };
  if (binding.fillTextureRef === null) return { gauge: { binding, fill: null, liveGap: null }, gaps: [] };
  const fillElement = document.createElement("div");
  fillElement.setAttribute("data-native-gauge-fill", binding.worldField ?? "");
  const fillTexture = textures.get(binding.fillTextureRef);
  const fillImage = fillTexture?.status === "resolved" ? textureImage(fillTexture.url) : null;
  if (fillImage !== null) fillElement.append(fillImage);
  const fillGap = fillTexture?.status === "resolved" ? [] : [fillTexture?.status === "gap" ? fillTexture.reason : textureNotInCatalogReason];
  return { gauge: { binding, fill: { element: fillElement, image: fillImage }, liveGap: null }, gaps: fillGap };
}

function staticTextureGapOrImage(node: NativeWindowNode, binding: NativeWindowFieldBinding | undefined,
  textures: ReadonlyMap<string, NativeWindowTextureResolution>): { readonly image: HTMLImageElement | null; readonly gap: string | null } {
  const isLiveValueOnUndrawnControl = binding?.worldField != null && !nativeWindowRenderedControlTypes.includes(node.type);
  return isLiveValueOnUndrawnControl ? noStaticTexture : firstTextureGapOrImage(node, textures);
}

function staticControlGaps(node: NativeWindowNode, anchorGaps: readonly string[]): string[] {
  const gaps = [...anchorGaps];
  if (!nativeWindowRenderedControlTypes.includes(node.type)) gaps.push(controlTypeUnsupportedPrefix + node.type);
  return gaps;
}

function placeControl(control: RenderedControl, rectangle: NativeWindowRectangle, parentRectangle: NativeWindowRectangle | null): void {
  control.rectangle = rectangle;
  placeNativeWindowElement(control.element, rectangle.left - (parentRectangle?.left ?? 0), rectangle.top - (parentRectangle?.top ?? 0),
    rectangle.width, rectangle.height);
  if (control.textureImage !== null) placeNativeWindowElement(control.textureImage, 0, 0, rectangle.width, rectangle.height);
  const gaugeFill = control.gauge?.fill ?? null;
  if (gaugeFill !== null) {
    placeNativeWindowElement(gaugeFill.element, 0, 0, 0, rectangle.height);
    if (gaugeFill.image !== null) placeNativeWindowElement(gaugeFill.image, 0, 0, 0, rectangle.height);
  }
  control.minimap?.resize(rectangle);
  control.textBox?.place(rectangle);
}

function refreshGauge(control: RenderedControl, gauge: RenderedGauge, boundEntities: NativeWindowBoundEntities): void {
  const worldField = gauge.binding.worldField!;
  const boundEntity = boundEntities[gauge.binding.boundEntity];
  if (boundEntity === null) {
    gauge.liveGap = adapterFieldAbsentPrefix + worldField;
    control.element.removeAttribute(nativeWindowBoundValueAttribute);
    control.element.removeAttribute(nativeWindowBoundMaximumAttribute);
    gauge.fill?.element.remove();
    return;
  }
  gauge.liveGap = null;
  const value = boundEntity[worldField];
  const maximum = boundEntity[gauge.binding.maximumField!];
  control.element.setAttribute(nativeWindowBoundValueAttribute, String(value));
  control.element.setAttribute(nativeWindowBoundMaximumAttribute, String(maximum));
  if (gauge.fill === null) return;
  const fillWidth = maximum > 0 ? Math.trunc(control.rectangle.width * value / maximum) : 0;
  gauge.fill.element.style.width = `${fillWidth}px`;
  if (gauge.fill.image !== null) gauge.fill.image.style.width = `${fillWidth}px`;
  if (gauge.fill.element.parentNode !== control.element) control.element.append(gauge.fill.element);
}

function controlGapReasons(control: RenderedControl): readonly string[] {
  return [...new Set([...control.staticGaps, ...(control.gauge?.liveGap ? [control.gauge.liveGap] : []), ...(control.minimap?.gaps ?? []),
    ...(control.textBox?.gaps ?? [])])];
}

function markControlGaps(control: RenderedControl): void {
  const reasons = controlGapReasons(control);
  if (reasons.length === 0) control.element.removeAttribute("data-native-gap");
  else control.element.setAttribute("data-native-gap", reasons.join(" "));
}

export function renderNativeWindow(container: HTMLElement, windowManifest: NativeWindowManifest, renderInputs: NativeWindowRenderInputs): RenderedNativeWindow {
  const { rectangles: initialRectangles, gaps: anchorGaps } = resolveNativeWindowRectangles(windowManifest.root, renderInputs.screen);
  const { bindingByNode, unplacedBindingGaps } = uniqueBindingNodes(windowManifest.root,
    renderInputs.fieldBindings.filter(binding => binding.windowId === windowManifest.windowId));
  const controls: RenderedControl[] = [];
  const renderNode = (node: NativeWindowNode, parent: NativeWindowNode | null): HTMLElement => {
    const rectangle = initialRectangles.get(node)!;
    const element = document.createElement("div");
    element.setAttribute("data-native-control", node.name);
    element.setAttribute("data-native-type", node.type);
    const binding = bindingByNode.get(node);
    const texture = staticTextureGapOrImage(node, binding, renderInputs.textures);
    if (texture.image !== null) element.append(texture.image);
    const bound = binding === undefined ? { gauge: null, gaps: [] } : gaugeFor(binding, renderInputs.textures);
    const nodeAnchorGaps = anchorGaps.filter(gap => gap.node === node).map(gap => gap.reason);
    const staticGaps = [...staticControlGaps(node, nodeAnchorGaps), ...(texture.gap === null ? [] : [texture.gap]), ...bound.gaps,
      ...(node === windowManifest.root ? unplacedBindingGaps : [])];
    const textBox = node.type === textBoxControlType ? renderTextBox(element, node, renderInputs.fonts) : null;
    controls.push({ node, parent, element, rectangle, textureImage: texture.image, staticGaps, gauge: bound.gauge, minimap: null, textBox });
    node.children.forEach(child => element.append(renderNode(child, node)));
    return element;
  };
  const element = renderNode(windowManifest.root, null);
  element.setAttribute("data-native-window", windowManifest.windowId);
  const radarTextureMap = windowManifest.windowId === radarTextureMapBinding.windowId
    ? controls.find(control => control.node.name === radarTextureMapBinding.controlName)?.element ?? null : null;
  const zoneNameTextBoxes = windowManifest.windowId === zoneNameTextBoxBinding.windowId
    ? controls.filter(control => control.textBox !== null && zoneNameTextBoxBinding.controlNames.includes(control.node.name)) : [];
  const showZoneName = (zoneName: string | null): void => {
    for (const control of zoneNameTextBoxes) {
      control.textBox!.showText(zoneName ?? "");
      markControlGaps(control);
    }
  };
  for (const control of controls.filter(candidate => candidate.node.type === minimapControlType)) {
    control.minimap = renderMinimapControl(control.element, control.rectangle, { localPlayer: renderInputs.boundEntities.localPlayer,
      minimapSource: renderInputs.minimapSource, radarTextureMap, onGapsChanged: () => markControlGaps(control), onZoneNameChanged: showZoneName });
  }
  let currentBoundEntities = renderInputs.boundEntities;
  const refresh = (boundEntities: NativeWindowBoundEntities): void => {
    currentBoundEntities = boundEntities;
    for (const control of controls) {
      if (control.gauge !== null) refreshGauge(control, control.gauge, boundEntities);
      control.minimap?.refresh(boundEntities.localPlayer);
      markControlGaps(control);
    }
  };
  const placeControls = (rectangles: ReadonlyMap<NativeWindowNode, NativeWindowRectangle>): void => {
    for (const control of controls) placeControl(control, rectangles.get(control.node)!, control.parent === null ? null : rectangles.get(control.parent)!);
  };
  placeControls(initialRectangles);
  refresh(renderInputs.boundEntities);
  container.append(element);
  return {
    element,
    get gaps() { return controls.flatMap(control => controlGapReasons(control).map(reason => ({ controlName: control.node.name, reason }))); },
    refresh,
    layout: screen => {
      placeControls(resolveNativeWindowRectangles(windowManifest.root, screen).rectangles);
      refresh(currentBoundEntities);
    },
    dispose: () => {
      controls.forEach(control => control.minimap?.dispose());
      element.remove();
    },
  };
}
