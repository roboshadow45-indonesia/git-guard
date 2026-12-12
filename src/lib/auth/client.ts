export async function signOut(): Promise<void> {
  await fetch("/api/auth/sign-out", {
    method: "POST",
    credentials: "include",
  });
  if (typeof window !== "undefined") {
    window.location.href = "/";
  }
}
