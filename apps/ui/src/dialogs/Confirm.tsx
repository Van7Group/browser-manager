import { t } from "../i18n/i18n.ts";
import { Modal, useFirstFocus } from "./Modal.tsx";

export function Confirm({ title, text, yes, no, onAnswer }: { title: string; text: string; yes: string; no?: string; onAnswer: (yes: boolean) => void }) {
  const safe = useFirstFocus<HTMLButtonElement>();
  return (
    <Modal title={title} actions={<>
      <button type="button" className="btn" ref={safe} onClick={() => onAnswer(false)}>{no ?? t("cancel")}</button>
      <button type="button" className="btn danger" onClick={() => onAnswer(true)}>{yes}</button>
    </>}>
      <p>{text}</p>
    </Modal>
  );
}
