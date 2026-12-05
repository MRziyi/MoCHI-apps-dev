const response = await fetch(new URL('../../vendor/museum/geography.json', import.meta.url)).catch(() => null);
export const MIDWEST_MAP = response?.ok ? await response.json() : [];
