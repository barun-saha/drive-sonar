import { ReactNode, useState } from 'react';
import { Popover, Text, UnstyledButton } from '@mantine/core';
import { LucideIcon } from 'lucide-react';

interface StatusBarPopoverProps {
  icon: LucideIcon;
  /** Short text shown in the status bar */
  text: string;
  /** Accessible name and tooltip of the button */
  label: string;
  /** CSS colour of the icon and text */
  color: string;
  /** Card content; call `close` to dismiss the card */
  children: (close: () => void) => ReactNode;
}

/** A status-bar entry that opens a card above itself. Closes on a second click, an outside click, or Escape. */
export function StatusBarPopover({ icon: Icon, text, label, color, children }: StatusBarPopoverProps) {
  const [opened, setOpened] = useState(false);
  const close = () => setOpened(false);

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="top-end"
      width={300}
      shadow="md"
      withArrow
      returnFocus
      hideDetached={false}
      transitionProps={{ duration: 0 }}
    >
      <Popover.Target>
        <UnstyledButton
          onClick={() => setOpened((current) => !current)}
          // Mantine handles Escape only inside the card, but focus stays here after opening it
          onKeyDown={(event) => {
            if (event.key === 'Escape') close();
          }}
          aria-label={label}
          title={label}
          style={{ display: 'flex', alignItems: 'center', gap: 4, color }}
        >
          <Icon size={14} aria-hidden />
          <Text span size="xs" fw={600} style={{ whiteSpace: 'nowrap' }}>
            {text}
          </Text>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>{children(close)}</Popover.Dropdown>
    </Popover>
  );
}
