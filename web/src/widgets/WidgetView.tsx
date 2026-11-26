import type { Widget } from "../../../shared/pack";
import { Chat } from "../screens/Chat";
import { Approvals } from "./Approvals";
import { Custom } from "./Custom";
import { registry } from "./registry";

export function WidgetView({ widget, onOpenChat }: { widget: Widget; onOpenChat: () => void }) {
  switch (widget.type) {
    case "chat":
      return <Chat />;
    case "markdown":
    case "table":
    case "metric":
    case "chart":
    case "files": {
      const C = registry[widget.type] as React.FC<{ widget: Widget }>;
      return <C widget={widget} />;
    }
    case "custom":
      return <Custom widget={widget} onOpenChat={onOpenChat} />;
    case "approvals":
      return <Approvals />;
  }
}
