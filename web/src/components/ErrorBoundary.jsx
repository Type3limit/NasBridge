import { Component } from "react";

/*
 * A part of the page that throws while rendering takes only itself down:
 * React would otherwise unmount the whole app and leave a blank (black) page.
 * The boundary shows `fallback` in its place (nothing by default; a function
 * gets the error) and logs what happened. A new `resetKey` (the next song,
 * say) lets the part try again.
 */
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`[ui] ${this.props.name || "section"} failed to render:`, error, info?.componentStack || "");
  }

  componentDidUpdate(previous) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }
    const { fallback = null } = this.props;
    return typeof fallback === "function" ? fallback(error) : fallback;
  }
}

// What the whole app shows when it cannot render: what went wrong and a way
// back, instead of an empty page.
export function AppCrash({ error }) {
  return (
    <main className="appCrash" role="alert">
      <h1>页面出了点问题</h1>
      <p>刷新一下通常就好了。如果反复出现，把下面这行发给维护的人。</p>
      <code>{String(error?.message || error || "未知错误").slice(0, 300)}</code>
      <button type="button" className="obsAction primary" onClick={() => window.location.reload()}>刷新页面</button>
    </main>
  );
}
