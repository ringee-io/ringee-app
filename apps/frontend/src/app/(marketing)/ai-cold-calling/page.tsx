import {
  SolutionPage,
  solutionMetadata
} from '@/features/marketing/components/solution-page';
import { requireSolution } from '@/features/marketing/content/solutions';

const solution = requireSolution('ai-cold-calling');
export const metadata = solutionMetadata(solution);

export default function AiColdCallingPage() {
  return <SolutionPage solution={solution} />;
}
