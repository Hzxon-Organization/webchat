import { discardMessage, retryMessage } from '../chat';
import type { ChatMessage } from '../e2ee/keyring';
import { Banner } from '../ui/Banner';

export function Unsent({ messages, one, many }: { messages: ChatMessage[]; one: string; many: string }) {
  if (!messages.length) return null;
  return (
    <Banner
      status="error"
      title={messages.length === 1 ? `One ${one} was not sent.` : `${messages.length} ${many} were not sent.`}
      endContent={
        <>
          <button type="button" className="btn btn-secondary sm" onClick={() => messages.forEach(retryMessage)}>Try again</button>
          <button type="button" className="btn btn-ghost" onClick={() => messages.forEach(discardMessage)}>Discard</button>
        </>
      }
    />
  );
}
