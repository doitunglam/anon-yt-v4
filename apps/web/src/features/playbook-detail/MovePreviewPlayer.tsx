import type { MoveUse, MoveVersionDetail } from '@aio/contract';

export interface MovePreviewPlayerProps {
  moveName: string;
  version: MoveVersionDetail;
  uses?: MoveUse[];
}

export function MovePreviewPlayer(_props: MovePreviewPlayerProps) {
  return <div>NotImplemented</div>;
}
