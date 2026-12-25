import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/class-names";

interface Props {
  /** 오류 화면에 적을 자리 이름("이 칸", "사이드바" 등). */
  name: string;
  children: ReactNode;
  /** 오류 화면이 원래 자리의 배치를 따르게 하는 클래스. */
  className?: string;
  /** 다시 열어도 안 될 때 빠져나갈 길(설정 화면 등). */
  onClose?: () => void;
}

/**
 * 이 안에서 난 렌더 예외를 여기서 멈춘다. 스스로 다시 시도하지 않으므로 예외가 계속돼도 반복하지 않고,
 * "다시 열기"를 누를 때만 안쪽을 새로 마운트한다.
 */
export class ErrorBoundary extends Component<Props, { error: Error | null; attempt: number }> {
  state = { error: null as Error | null, attempt: 0 };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`${this.props.name} 화면 오류:`, error, info.componentStack);
  }

  render() {
    const { error, attempt } = this.state;
    const { name, children, className, onClose } = this.props;
    if (!error) return <Fragment key={attempt}>{children}</Fragment>;
    return (
      <div role="alert" data-slot="error-boundary" className={cn("flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 overflow-auto p-3 text-center text-xs", className)}>
        <p className="font-medium text-foreground">{name}에서 문제가 생겼습니다</p>
        <p className="max-w-full break-words text-muted-foreground">{error.message}</p>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => this.setState({ error: null, attempt: attempt + 1 })}>다시 열기</Button>
          {onClose && <Button size="sm" variant="outline" onClick={onClose}>닫기</Button>}
        </div>
      </div>
    );
  }
}
