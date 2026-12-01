/**
 * API 请求客户端：统一带同源凭据的 fetch 封装，401 时广播登录失效事件供上层处理。
 */
export const dispatchAuthExpired = () => {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("xinke-auth-expired"));
};

export const apiFetch = (input: RequestInfo | URL, init: RequestInit = {}) =>
  fetch(input, { ...init, credentials: "include" }).then((response) => {
    if (response.status === 401) dispatchAuthExpired();
    return response;
  });
