export const dispatchAuthExpired = () => {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("xinke-auth-expired"));
};

export const apiFetch = (input: RequestInfo | URL, init: RequestInit = {}) =>
  fetch(input, { ...init, credentials: "include" }).then((response) => {
    if (response.status === 401) dispatchAuthExpired();
    return response;
  });
