import Square from '@/shapes/Square';
import { sum as plus } from '@/math/sum';

export function Panel() {
  return <Square side={plus([1, 2])} />;
}
