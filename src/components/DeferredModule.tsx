/**
 * 延迟加载模块容器：为按需加载的页面提供加载提示，并在加载失败时提示刷新重试。
 */
import { Component, Suspense, type ReactNode } from 'react';

export class DeferredModule extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return <section aria-label={this.props.name}>
      <p role="alert" className="red">{this.props.name}加载失败，请刷新页面后重试。</p>
      <button type="button" className="secondary-btn" onClick={() => window.location.reload()}>刷新页面</button>
    </section>;
    return <Suspense fallback={<p role="status">正在加载{this.props.name}…</p>}>
      {this.props.children}
    </Suspense>;
  }
}
