import { Button, Field, Input } from "@fluentui/react-components";
import { ThemeSwitch } from "./ThemeProvider";
import { LegalLine, Wordmark } from "./ObsidianShell";
import AccessField from "../fx/AccessField";
import FractureTitle from "../fx/FractureTitle";

// Sign-in: the wordmark large on the light field, the form on one glass pane
// that the prism streamlines (fx/AccessField) part around.
export default function AccessPage({ mode, setMode, email, setEmail, password, setPassword, displayName, setDisplayName, onSubmit, toast }) {
  const register = mode === "register";
  return <div className="page obsAccess">
    {toast}
    <header className="obsAccessBar"><Wordmark/><ThemeSwitch compact/></header>
    <main className="obsAccessStage">
      <AccessField/>
      <div className="obsAccessCopy">
        <FractureTitle><h1 className="obsAccessTitle obsSerif">NAS Bridge</h1></FractureTitle>
        <p>连接，无限可能。将远端存储、媒体与协作，汇聚于你的私人云端。</p>
        <ul className="obsAccessPoints" aria-label="能做什么"><li>直连传输</li><li>多端协作</li><li>媒体随行</li></ul>
      </div>
      <section className="obsAccessPane" aria-label={register ? "创建账户" : "登录账户"}>
        <h2>{register ? "创建你的连接" : "欢迎回到工作台"}</h2>
        <div className="obsSegment obsAccessMode" role="tablist" aria-label="账户操作">
          <button type="button" role="tab" className={`obsSegmentItem${register ? "" : " active"}`} aria-selected={!register} onClick={() => setMode("login")}>登录</button>
          <button type="button" role="tab" className={`obsSegmentItem${register ? " active" : ""}`} aria-selected={register} onClick={() => setMode("register")}>注册</button>
        </div>
        <form className="obsAccessForm" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
          <Field label="邮箱 / 用户名"><Input type="text" value={email} placeholder="name@example.com" autoComplete="email" onChange={(_, data) => setEmail(data.value)}/></Field>
          <Field label="密码"><Input type="password" value={password} placeholder="输入登录密码" autoComplete={register ? "new-password" : "current-password"} onChange={(_, data) => setPassword(data.value)}/></Field>
          {register && <Field label="显示名称"><Input value={displayName} placeholder="例如：家用 NAS" autoComplete="nickname" onChange={(_, data) => setDisplayName(data.value)}/></Field>}
          <Button className="obsAccessSubmit" appearance="primary" type="submit">{register ? "创建并进入" : "进入控制台"}</Button>
        </form>
      </section>
    </main>
    <LegalLine className="obsAccessLegal"/>
  </div>;
}
