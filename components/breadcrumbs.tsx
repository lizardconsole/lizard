import { Fragment } from "react";
import Link from "next/link";
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

export interface BreadcrumbMenuItem {
  label: string;
  link: string;
  icon: LucideIcon;
}

export interface BreadcrumbItem {
  label: string;
  link?: string;
  menu?: BreadcrumbMenuItem[];
}

interface BreadcrumbMenuProps {
  item: BreadcrumbItem;
  menu: BreadcrumbMenuItem[];
  isLast: boolean;
}

function BreadcrumbMenu({ item, menu, isLast }: BreadcrumbMenuProps) {
  return (
    <>
      {!isLast && item.link && <BreadcrumbLink render={<Link href={item.link} />}>{item.label}</BreadcrumbLink>}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={`${item.label}: switch page`}
              className="inline-flex cursor-pointer items-center gap-1 rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          }
        >
          {isLast && <span className="font-normal text-foreground">{item.label}</span>}
          <ChevronDown className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          {menu.map((entry) => (
            <DropdownMenuItem
              key={entry.link}
              className={cn(entry.link === item.link && "font-medium text-primary")}
              render={<Link href={entry.link} aria-current={entry.link === item.link ? "page" : undefined} />}
            >
              <entry.icon />
              {entry.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

interface BreadcrumbLabelProps {
  item: BreadcrumbItem;
  isLast: boolean;
}

function BreadcrumbLabel({ item, isLast }: BreadcrumbLabelProps) {
  if (item.menu) return <BreadcrumbMenu item={item} menu={item.menu} isLast={isLast} />;
  if (isLast || !item.link) return <BreadcrumbPage>{item.label}</BreadcrumbPage>;
  return <BreadcrumbLink render={<Link href={item.link} />}>{item.label}</BreadcrumbLink>;
}

export interface BreadcrumbsProps {
  items: BreadcrumbItem[];
  className?: string;
}

export function Breadcrumbs({ items, className }: BreadcrumbsProps) {
  return (
    <div className={cn("flex items-center gap-2 mb-4", className)}>
      <SidebarTrigger variant="secondary" className="shrink-0 md:hidden" />
      <Breadcrumb className="min-w-0">
        <BreadcrumbList className="flex-nowrap overflow-x-auto scrollbar-thin">
          {items.map((item, i) => {
            const isLast = i === items.length - 1;
            return (
              <Fragment key={i}>
                <BreadcrumbItem className="shrink-0">
                  <BreadcrumbLabel item={item} isLast={isLast} />
                </BreadcrumbItem>
                {!isLast && <BreadcrumbSeparator className="shrink-0" />}
              </Fragment>
            );
          })}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );
}
