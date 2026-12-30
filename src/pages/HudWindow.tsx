import { pushOverlayConfig } from '../desktop';
import { saveSettings, useApp } from '../store/store';
import { OverlayHud } from '../ui/OverlayHud';

/** Ventana transparente sobre el juego: habilidad a subir, minimapa, CS, oro y compra. */
export function HudWindow() {
  const { overlay } = useApp().settings;
  return (
    <div className="hud-fade">
      <OverlayHud
        overlay={overlay}
        onUpdate={(change) => {
          const next = { ...overlay, ...change };
          saveSettings({ overlay: next });
          void pushOverlayConfig(next);
        }}
      />
    </div>
  );
}
