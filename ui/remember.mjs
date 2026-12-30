import { toast } from "./common.mjs";

export const rememberOption = `<label class="check-row remember" title="勾选后，成功同步时由 Windows 加密保存。取消勾选会清除已保存的密码。"><input data-remember type="checkbox" disabled>记住密码</label>`;

export function wireRemember(s, root, route, data) {
  const input = root.querySelector("[data-remember]");
  input.checked = !!data.remember;
  input.disabled = !data.canRemember;
  if (input.disabled)
    input.parentElement.title = "Windows 加密暂不可用，本次不会保存密码。";
  input.onchange = async () => {
    const enabled = input.checked;
    input.disabled = true;
    try {
      const previous = s.savedPasswords?.includes(route.account);
      s.savedPasswords = await window.courses.remember({ ...route, enabled });
      if (!enabled && previous) toast("已清除这个账号的本机密码");
    } catch (e) {
      input.checked = !enabled;
      toast(e.message, true);
    } finally {
      if (
        input.isConnected &&
        !root.querySelector("input:not([data-remember])")?.disabled
      )
        input.disabled = false;
    }
  };
}
