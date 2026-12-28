import { useSearchParams } from 'react-router-dom';
import { SchedulesView } from '@/features/schedules/ui/SchedulesView';

export function SchedulesPage() {
  const [params] = useSearchParams();
  return <SchedulesView initialScheduleId={params.get('plan')} />;
}
