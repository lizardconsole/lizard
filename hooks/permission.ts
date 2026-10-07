"use client";

import { useMemo } from "react";
import { useAuth } from "@/components/auth-context";

export interface Permission {
  isAdmin: boolean;
  canEdit: boolean;
  canManage: boolean;
}

export function usePermission(): Permission {
  const { isAdmin, isTeamEditor, isTeamManager } = useAuth();
  return useMemo(
    () => ({ isAdmin, canEdit: isAdmin || isTeamManager || isTeamEditor, canManage: isAdmin || isTeamManager }),
    [isAdmin, isTeamEditor, isTeamManager],
  );
}
