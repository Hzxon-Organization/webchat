import type { ComponentProps } from 'react';
import { CheckItem } from '../ui/List';

/** CheckItem under the name and props the agent screens still use. */
export const PickItem = ({ isDisabled, ...props }: Omit<ComponentProps<typeof CheckItem>, 'disabled'> & { isDisabled?: boolean }) => (
  <CheckItem {...props} disabled={isDisabled} />
);
