import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// Sau mỗi lần web cập nhật, tab đang mở có thể còn trỏ tới tệp mã cũ đã bị thay → tự tải lại trang (tối đa 1 lần/phút).
window.addEventListener("vite:preloadError", (e) => {
  const last = Number(sessionStorage.getItem("ths.reloadAt") || 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("ths.reloadAt", String(Date.now()));
  e.preventDefault();
  location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
