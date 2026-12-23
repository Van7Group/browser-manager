const MAX = 1024 * 1024;

/** Lets the person choose a picture. Gives null when it is not a picture up to 1 MB. */
export function pickIcon(done: (icon: string | null) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/webp,image/gif,image/x-icon";
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    if (!input.accept.split(",").includes(file.type.replace("vnd.microsoft.icon", "x-icon")) || file.size > MAX) return done(null);
    const reader = new FileReader();
    reader.onload = () => done((reader.result as string).replace("vnd.microsoft.icon", "x-icon"));
    reader.onerror = () => done(null);
    reader.readAsDataURL(file);
  };
  input.click();
}
