import {
  SolutionPage,
  solutionMetadata
} from '@/features/marketing/components/solution-page';
import { requireSolution } from '@/features/marketing/content/solutions';

const solution = requireSolution('cold-calling-software');
export const metadata = solutionMetadata(solution);

export default function ColdCallingSoftwarePage() {
  return <SolutionPage solution={solution} />;
}
