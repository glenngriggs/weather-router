/** "marine warnings, storms and shallow banks" */
export function joinNames(names: string[]): string {
  return [...names.slice(0, -2), names.slice(-2).join(' and ')].join(', ');
}
