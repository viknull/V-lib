export async function fetchAuthUser(): Promise<unknown | null> {
  const response = await fetch('/api/auth/me');
  if (!response.ok) {
    return null;
  }

  const data = await response.json();
  return data.user ?? null;
}

export async function loginUser(username: string, password: string): Promise<unknown> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Login failed');
  }

  return data.user;
}

export async function logoutUser(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' });
}
