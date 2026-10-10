import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { normalizeCode } from "./shared/engine";
import { AdminApp } from "./client/admin/AdminApp";
import { HostApp } from "./client/admin/HostApp";
import { PlayApp } from "./client/play/PlayApp";
import { ScreenApp } from "./client/screen/ScreenApp";
import { TopPage } from "./client/TopPage";
import { Overlays } from "./client/ui";

/**
 * 画面の振り分け:
 *   /               トップ（参加コード入力）
 *   /play/CODE      参加チーム画面（QRコードの行き先）
 *   /screen/CODE    会場スクリーン表示
 *   /admin          司会者ログイン・ゲーム一覧
 *   /admin/CODE     司会者コントロール
 */
function route() {
  const [, head, tail] = location.pathname.split("/");
  const code = normalizeCode(tail ?? "");
  if (head === "admin") return code ? <HostApp code={code} /> : <AdminApp />;
  if (head === "play" && code) return <PlayApp code={code} />;
  if (head === "screen" && code) return <ScreenApp code={code} />;
  return <TopPage />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {route()}
    <Overlays />
  </StrictMode>,
);
