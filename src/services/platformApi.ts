const base =
  (import.meta.env.VITE_API_URL || "/api").replace(/\/+$/, "") + "/platform";
const key = "medstock.platform.session." + base;
export const platformSession = () => sessionStorage.getItem(key) || "";
export function setPlatformSession(token: string) {
  if (token) sessionStorage.setItem(key, token);
  else sessionStorage.removeItem(key);
}
export async function platformApi<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const token = platformSession();
  const response = await fetch(base + path, {
    method,
    cache: "no-store",
    signal: AbortSignal.timeout(45000),
    headers: {
      "Content-Type": "application/json",
      ...(token && path !== "/login"
        ? { Authorization: "Bearer " + token }
        : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (path !== "/login" && token !== platformSession())
    throw Error("Session changed");
  if (response.status === 401 && path !== "/login") {
    setPlatformSession("");
    window.dispatchEvent(new Event("platform-expired"));
  }
  if (!response.ok)
    throw Error(data?.fields?.[0]?.message || data?.error || "Request failed");
  if (data === null) throw Error("Incomplete response");
  return data;
}
