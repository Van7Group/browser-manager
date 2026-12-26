interface Board { write(text: string): unknown; read(): Promise<string>; clear(): unknown }

/** Copies a password for a short time. What the person has copied since then is not touched. */
export function createSecretCopy(board: Board, life = 60_000) {
  let timer: NodeJS.Timeout | undefined, secret = "";
  const end = async (): Promise<void> => {
    clearTimeout(timer);
    const mine = secret;
    secret = "";
    if (mine && (await board.read()) === mine) await board.clear();
  };
  const copy = async (text: string): Promise<void> => {
    clearTimeout(timer);
    await board.write(text);
    secret = text;
    timer = setTimeout(() => void end().catch(() => {}), life);
  };
  return Object.assign(copy, { end });
}
