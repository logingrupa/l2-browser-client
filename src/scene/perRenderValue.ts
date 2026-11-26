export type PerRenderValue<Value> = (renderId: number) => Value;

export function createPerRenderValue<Value>(compute: () => Value): PerRenderValue<Value> {
  let computedRenderId: number | null = null, computed: Value | undefined;
  return renderId => {
    if (computedRenderId !== renderId) {
      computed = compute();
      computedRenderId = renderId;
    }
    return computed as Value;
  };
}
