/** "✓ Chase Freedom ••1234 saved." at the top of the screen after a save. */
export function SavedNote({ name }: { name?: string }) {
  if (!name) return null;
  return (
    <p role="status" className="mb-3 text-sm font-medium text-green-800 dark:text-green-400">
      <span aria-hidden>✓ </span>
      {name} saved.
    </p>
  );
}
