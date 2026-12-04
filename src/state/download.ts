/** Save a file through the browser's normal download (no dialog we can observe). */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a); // some browsers ignore clicks on detached links
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** A project name made safe for a file name. */
export const safeFileName = (name: string): string => name.replace(/[^\w.-]+/g, '_') || 'project';
