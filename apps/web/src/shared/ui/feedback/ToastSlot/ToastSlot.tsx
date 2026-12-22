import { useEffect, useState, type ReactNode } from 'react';
import { Box } from '@mantine/core';
import { useToastSlot } from '../ToastProvider';
import classes from './ToastSlot.module.css';

export interface ToastSlotProps {
  /** Reserved for a caller's markup; the slot only hosts the band. */
  children?: ReactNode;
  /** Register this host only after its layer has entered. */
  enabled?: boolean;
}

/** Hosts the active toast region within an open layer for accessible announcements. */
export function ToastSlot({ children, enabled = true }: ToastSlotProps): ReactNode {
  const { registerSlot } = useToastSlot();
  const [region, setRegion] = useState<HTMLDivElement | null>(null);
  useEffect(
    () => (region && enabled ? registerSlot(region) : undefined),
    [region, enabled, registerSlot],
  );

  return (
    <>
      <Box className={classes.band}>
        <Box ref={setRegion} className={classes.region} />
      </Box>
      {children}
    </>
  );
}
