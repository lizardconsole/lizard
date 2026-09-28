import { Fragment, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

export interface ContentProps extends Omit<ComponentProps<"div">, "children"> {
  children: string | null | undefined;
  name?: string;
  type?: string;
  paragraphClassName?: string;
}

const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028]/;

function paragraphsOf(text: string): string[][] {
  const paragraphs: string[][] = [];
  for (const block of text.split("\u2029")) {
    let current: string[] = [];
    for (const line of block.split(LINE_BREAK)) {
      if (line.trim() === "") {
        if (current.length > 0) paragraphs.push(current);
        current = [];
      } else {
        current.push(line.trimEnd());
      }
    }
    if (current.length > 0) paragraphs.push(current);
  }
  return paragraphs;
}

function renderLines(lines: string[]) {
  return lines.map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {line}
    </Fragment>
  ));
}

export function Content({ children, name, type, className, paragraphClassName, ...rest }: ContentProps) {
  if (!children) return null;
  const paragraphs = paragraphsOf(children);
  const [first] = paragraphs;
  if (!first) return null;
  return (
    <div className={cn("space-y-2 wrap-break-word", className)} data-name={name} data-type={type} {...rest}>
      {paragraphs.length === 1
        ? renderLines(first)
        : paragraphs.map((lines, i) => (
            <p key={i} className={paragraphClassName}>
              {renderLines(lines)}
            </p>
          ))}
    </div>
  );
}
