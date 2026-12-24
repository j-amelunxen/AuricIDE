import { StatusIcon } from './StatusIcon';
import { client } from '../client';

export function Toolbar() {
  client.send('opened');
  return (
    <div>
      <StatusIcon name="save" />
      <StatusIcon name="undo" />
    </div>
  );
}
