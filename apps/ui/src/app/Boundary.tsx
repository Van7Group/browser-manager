import { Component, type ReactNode } from "react";
import { t } from "../i18n/i18n.ts";

export class Boundary extends Component<{ close: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="app no-side">
        <div className="titlebar-strip" />
        <div className="card-wrap"><main className="card"><div className="empty">{t("err.crash")}
          <div className="page-acts center"><button className="btn primary" onClick={() => this.setState({ failed: false })}>{t("err.again")}</button><button className="btn" onClick={this.props.close}>{t("close")}</button></div>
        </div></main></div>
      </div>
    );
  }
}
