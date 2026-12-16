import { type Client } from '../types/api';

export function formatClientOptionLabel(client: Client, clients: Client[]): string {
  const normalizedName = client.name.trim().toLowerCase();
  const hasDuplicateName = clients.some(
    (other) => other.id !== client.id && other.name.trim().toLowerCase() === normalizedName
  );

  if (!hasDuplicateName) {
    return client.name;
  }

  const meta = [client.department?.trim(), `#${client.id}`].filter(Boolean).join(' · ');
  return `${client.name} (${meta})`;
}
