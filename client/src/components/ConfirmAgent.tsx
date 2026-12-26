import type { UserDTO } from '../../../shared/types';
import { confirmAgent } from '../chat';
import { Banner } from '../ui/Banner';

export const ConfirmAgent = ({ user }: { user: UserDTO }) => (
  <Banner
    status="warning"
    container="section"
    title={`The server says ${user.displayName} is yours, but you did not connect it in this browser.`}
    description="Confirm it only if you connected it on another device."
    endContent={
      <button type="button" className="btn btn-secondary sm" onClick={() => void confirmAgent(user.id)}>
        It is my agent
      </button>
    }
  />
);
