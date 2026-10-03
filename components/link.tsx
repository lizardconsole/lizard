"use client";

import { cloneElement, useTransition } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";

type NextLinkProps = React.ComponentProps<typeof NextLink>;

export interface PendingProps {
  pending?: boolean;
}

interface RenderTargetProps extends PendingProps {
  render?: React.ReactElement;
  nativeButton?: boolean;
}

export interface LinkProps extends Omit<NextLinkProps, "href"> {
  href: string;
  render?: React.ReactElement<RenderTargetProps>;
}

function isPlainLeftClick(event: React.MouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function opensInPlace(target: string | undefined): boolean {
  return !target || target === "_self";
}

export function Link({ href, replace = false, scroll = true, onClick, render, children, ...props }: LinkProps) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();

  function handleClick(event: React.MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (!isPlainLeftClick(event) || !opensInPlace(props.target) || props.download !== undefined) return;
    event.preventDefault();
    if (loading) return;
    startTransition(() => {
      if (replace) router.replace(href, { scroll });
      else router.push(href, { scroll });
    });
  }

  const anchorProps = {
    ...props,
    href,
    replace,
    scroll,
    onClick: handleClick,
    "aria-busy": loading || undefined,
    "data-loading": loading || undefined,
  };

  if (!render) return <NextLink {...anchorProps}>{children}</NextLink>;
  return cloneElement(render, { pending: loading, nativeButton: false, render: <NextLink {...anchorProps} /> }, children);
}
