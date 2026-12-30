import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

interface QueryTooltipProps {
  query: string;
}

export function QueryTooltip({ query }: QueryTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="code block truncate" />}>{query}</TooltipTrigger>
      <TooltipContent align="start" className="max-w-2xl">
        <span className="code max-h-(--available-height) cursor-text overflow-y-auto whitespace-pre-wrap wrap-anywhere select-text">
          {query}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
