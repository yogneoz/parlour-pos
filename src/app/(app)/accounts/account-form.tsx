"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { saveAccountAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge } from "@/components/ui/badge";
import { CheckboxField, Field, FormError } from "@/components/form-field";
import { useFormValues } from "@/lib/use-form-values";
import type { ActionState } from "@/lib/forms";
import {
  ACCOUNT_CLASS_LABELS,
  ACCOUNT_TYPE_LABELS,
  CLASSIFICATIONS_BY_TYPE,
  normalBalanceFor,
  type AccountClass,
  type AccountType,
} from "@/lib/coa";

export type AccountFormValues = {
  id: string;
  code: string;
  name: string;
  type: string;
  classification: string;
  parentId: string | null;
  isGroup: boolean;
  isCash: boolean;
  active: boolean;
  description: string | null;
};

const TYPES = Object.keys(CLASSIFICATIONS_BY_TYPE) as AccountType[];

export function AccountForm({
  account,
  groups,
}: {
  account: AccountFormValues | null;
  groups: { id: string; code: string; name: string }[];
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveAccountAction, {});
  const initialType = (TYPES.includes(account?.type as AccountType) ? account?.type : "EXPENSE") as AccountType;
  const [type, setType] = useState<AccountType>(initialType);
  const [classification, setClassification] = useState<AccountClass>(
    (CLASSIFICATIONS_BY_TYPE[initialType].includes(account?.classification as AccountClass)
      ? account?.classification
      : CLASSIFICATIONS_BY_TYPE[initialType][0]) as AccountClass,
  );
  const [isGroup, setIsGroup] = useState(account?.isGroup ?? false);
  const [isCash, setIsCash] = useState(account?.isCash ?? false);
  const [active, setActive] = useState(account?.active ?? true);
  const { values, setValues, field } = useFormValues({
    code: account?.code ?? "",
    name: account?.name ?? "",
    parentId: account?.parentId ?? "",
    description: account?.description ?? "",
  });

  const onTypeChange = (next: AccountType) => {
    setType(next);
    setClassification(CLASSIFICATIONS_BY_TYPE[next][0]);
  };

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={account?.id ?? ""} />

      <Field label="Code">
        <Input {...field("code")} placeholder="e.g. 6080" maxLength={10} required />
      </Field>
      <Field label="Account name">
        <Input {...field("name")} placeholder="e.g. Staff Welfare" maxLength={120} required />
      </Field>

      <Field label="Type">
        <Select
          name="type"
          value={type}
          onChange={(e) => onTypeChange(e.target.value as AccountType)}
        >
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {ACCOUNT_TYPE_LABELS[t]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Group under">
        <Select
          name="classification"
          value={classification}
          onChange={(e) => setClassification(e.target.value as AccountClass)}
        >
          {CLASSIFICATIONS_BY_TYPE[type].map((c) => (
            <option key={c} value={c}>
              {ACCOUNT_CLASS_LABELS[c]}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Parent account" hint="Optional. Parent must be a group account.">
        <SearchableSelect
          name="parentId"
          value={values.parentId}
          onChange={(id) => setValues((v) => ({ ...v, parentId: id }))}
          options={groups.map((g) => ({
            value: g.id,
            label: `${g.code} — ${g.name}`,
            keywords: `${g.code} ${g.name}`,
          }))}
          placeholder="None (top level)"
          searchPlaceholder="Search group account code or name..."
        />
      </Field>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium leading-none">Normal balance</span>
        <div className="flex h-10 items-center">
          <Badge variant="secondary">
            {normalBalanceFor(classification) === "DEBIT" ? "Debit (Dr)" : "Credit (Cr)"} — from group
          </Badge>
        </div>
      </div>

      <Field label="Description" className="sm:col-span-2">
        <Textarea {...field("description")} rows={2} maxLength={300} placeholder="Optional note" />
      </Field>

      <div className="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
        <CheckboxField label="Group account (header only, no postings)" name="isGroup" checked={isGroup} onChange={setIsGroup} />
        <CheckboxField label="Cash account" name="isCash" checked={isCash} onChange={setIsCash} />
        <CheckboxField label="Active" name="active" checked={active} onChange={setActive} />
      </div>

      <FormError error={state.error} />

      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton>{account ? "Save changes" : "Create account"}</SubmitButton>
        <Button asChild variant="outline">
          <Link href="/accounts">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
