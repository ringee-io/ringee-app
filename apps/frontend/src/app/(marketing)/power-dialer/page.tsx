import {
  SolutionPage,
  solutionMetadata
} from '@/features/marketing/components/solution-page';
import { requireSolution } from '@/features/marketing/content/solutions';

const solution = requireSolution('power-dialer');
export const metadata = solutionMetadata(solution);

export default function PowerDialerPage() {
  return <SolutionPage solution={solution} />;
}
