import { Card, CardContent, Skeleton } from "@/components/ui";

export default function AppWorkspaceLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading workspace">
      <div className="flex flex-col gap-3 border-b border-warm-border/80 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <Skeleton className="h-9 w-32" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card padding="sm">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="mt-3 h-7 w-14" />
        </Card>
        <Card padding="sm">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="mt-3 h-7 w-14" />
        </Card>
        <Card padding="sm">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="mt-3 h-7 w-14" />
        </Card>
        <Card padding="sm">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="mt-3 h-7 w-20" />
        </Card>
      </div>

      <Card padding="none">
        <CardContent className="divide-y divide-border">
          {[0, 1, 2, 3].map((row) => (
            <div
              key={row}
              className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
            >
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Skeleton className="h-5 w-16 rounded-full" />
                  <Skeleton className="h-4 w-48" />
                </div>
                <Skeleton className="h-3 w-64 max-w-full" />
              </div>
              <Skeleton className="h-8 w-24" />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
