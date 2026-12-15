import { NightVerifying } from '../features/night/NightVerifying';

/** Screen 4: transient. Runs the verify state machine, then replaces itself with the result. */
export function Verifying() {
  return <NightVerifying />;
}
