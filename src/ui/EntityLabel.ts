import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { WorldEntity } from "../world/worldTypes";
import { projectPositionToRef, type WorldCanvasSize } from "../scene/projectPosition";

export class EntityLabel {
  readonly element = document.createElement("button");
  private readonly projected = new Vector3();
  private shownX = Number.NaN;
  private shownY = Number.NaN;
  private readonly name = document.createElement("span");
  private readonly health = document.createElement("span");
  private readonly fill = document.createElement("span");
  private readonly diagnostic = document.createElement("span");

  constructor(container: HTMLElement, entity: WorldEntity, onSelect: () => void) {
    this.element.type = "button";
    this.element.className = "entity-label";
    this.element.dataset.entityId = entity.id;
    this.element.dataset.kind = entity.kind;
    this.health.className = "entity-health";
    this.fill.className = "entity-health-fill";
    this.health.append(this.fill);
    this.diagnostic.className = "entity-diagnostic";
    this.diagnostic.hidden = true;
    this.element.append(this.name, this.health, this.diagnostic);
    this.element.addEventListener("click", onSelect);
    container.append(this.element);
    this.setState(entity);
  }

  setState(entity: WorldEntity): void {
    this.name.textContent = entity.displayName;
    this.element.setAttribute("aria-label", `Select ${entity.displayName}`);
    const fraction = entity.maximumHealth > 0 ? Math.max(0, Math.min(1, entity.health / entity.maximumHealth)) : 0;
    this.fill.style.transform = `scaleX(${fraction})`;
    this.health.setAttribute("role", "meter");
    this.health.setAttribute("aria-label", `${entity.displayName} health`);
    this.health.setAttribute("aria-valuemin", "0");
    this.health.setAttribute("aria-valuemax", String(entity.maximumHealth));
    this.health.setAttribute("aria-valuenow", String(entity.health));
  }

  update(scene: Scene, position: Vector3, height: number, canvasSize: WorldCanvasSize): void {
    if (!projectPositionToRef(scene, position.x, position.y + height, position.z, canvasSize, this.projected)) return;
    const { x, y, z } = this.projected;
    const hidden = z < 0 || z > 1 || x < 0 || x > canvasSize.width || y < 0 || y > canvasSize.height;
    if (this.element.hidden !== hidden) this.element.hidden = hidden;
    if (hidden || (x === this.shownX && y === this.shownY)) return;
    this.shownX = x; this.shownY = y;
    this.element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  }

  setDiagnostic(text: string | null): void {
    this.diagnostic.textContent = text ?? "";
    this.diagnostic.hidden = text === null;
  }

  select(isSelected: boolean): void { this.element.setAttribute("aria-pressed", String(isSelected)); }
  dispose(): void { this.element.remove(); }
}
