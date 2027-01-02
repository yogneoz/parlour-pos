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
import { BANK_TYPES, BANK_TYPE_LABELS } from "@/lib/banks";
import {
  ACCOUNT_CLASS_LABELS,
  ACCOUNT_TYPE_LABELS,
  CLASSIFICATIONS_BY_TYPE,
  CODES,
  normalBalanceFor,
  type AccountClass,
  type AccountType,
} from "@/lib/coa";

export type AccountBankValues = {
  bankName: string;
  accountNumber: string;
  branch: string;
  type: string;
};

export type AccountFormValues = {
  id: string;
  code: string;
  name: string;
  type: string;
  classification: string;
  parentId: string | null;
  isGroup: boolean;
  isCash: boolean;
  isTill: boolean;
  isBank: boolean;
  active: boolean;
  description: string | null;
  bankAccount: AccountBankValues | null;
};

export type AccountGroupOption = {
  id: string;
  code: string;
  name: string;
  type: string;
  classification: string;
};

const TYPES = Object.keys(CLASSIFICATIONS_BY_TYPE) as AccountType[];

export function AccountForm({
  account,
  groups,
  mode,
  parentGroup,
}: {
  account: AccountFormValues | null;
  groups: AccountGroupOption[];
  mode: "group" | "ledger" | "edit";
  parentGroup?: AccountGroupOption | null;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(saveAccountAction, {});
  const isGroup = mode === "group" || Boolean(account?.isGroup);
  const fixedParent = mode === "ledger" ? parentGroup ?? null : null;
  const initialParent =
    fixedParent ?? groups.find((g) => g.id === (account?.parentId ?? "")) ?? null;
  const initialType = (
    TYPES.includes((initialParent?.type ?? account?.type) as AccountType)
      ? initialParent?.type ?? account?.type
      : "EXPENSE"
  ) as AccountType;
  const initialClassification = (
    CLASSIFICATIONS_BY_TYPE[initialType].includes(
      (initialParent?.classification ?? account?.classification) as AccountClass,
    )
      ? initialParent?.classification ?? account?.classification
      : CLASSIFICATIONS_BY_TYPE[initialType][0]
  ) as AccountClass;
  const [type, setType] = useState<AccountType>(initialType);
  const [classification, setClassification] = useState<AccountClass>(initialClassification);
  const [isTill, setIsTill] = useState(account?.isTill ?? false);
  const [isCash, setIsCash] = useState(account?.isCash ?? false);
  const [isBank, setIsBank] = useState(
    (!isGroup && initialParent?.code === CODES.BANK_GROUP) || (account?.isBank ?? false),
  );
  const [active, setActive] = useState(account?.active ?? true);
  const [bankType, setBankType] = useState(account?.bankAccount?.type || "CURRENT");
  const { values, setValues, field } = useFormValues({
    code: account?.code ?? "",
    name: account?.name ?? "",
    parentId: fixedParent?.id ?? account?.parentId ?? "",
    description: account?.description ?? "",
    bankName: account?.bankAccount?.bankName ?? "",
    bankAccountNumber: account?.bankAccount?.accountNumber ?? "",
    bankBranch: account?.bankAccount?.branch ?? "",
  });

  const selectedParent = fixedParent ?? groups.find((g) => g.id === values.parentId) ?? null;
  const underBankGroup = !isGroup && selectedParent?.code === CODES.BANK_GROUP;
  const isAssetLedger = !isGroup && type === "ASSET";
  const showBankFields = isAssetLedger && (isBank || underBankGroup);
  const onTypeChange = (next: AccountType) => {
    setType(next);
    setClassification(CLASSIFICATIONS_BY_TYPE[next][0]);
    if (next !== "ASSET") {
      setIsTill(false);
      setIsCash(false);
      setIsBank(false);
    }
  };

  const onParentChange = (id: string) => {
    setValues((v) => ({ ...v, parentId: id }));
    const parent = groups.find((g) => g.id === id);
    if (!parent) return;
    if (!isGroup && parent.code === CODES.BANK_GROUP) setIsBank(true);
    if (TYPES.includes(parent.type as AccountType)) {
      const nextType = parent.type as AccountType;
      setType(nextType);
      if (CLASSIFICATIONS_BY_TYPE[nextType].includes(parent.classification as AccountClass)) {
        setClassification(parent.classification as AccountClass);
      }
    }
  };

  const bankDescription = underBankGroup
    ? "Required for ledgers under 1020 Bank Accounts. Saves a linked bank account for POS Bank / QR, receipts, payments and settlements."
    : "Links a bank account record so it shows in POS Bank / QR, receipts, payments and settlements.";

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={account?.id ?? ""} />
      <input type="hidden" name="accountKind" value={isGroup ? "group" : "ledger"} />

      <Field
        label="Code"
        hint={
          underBankGroup
            ? "Bank ledger under 1020: use a free code from 1021 to 1099."
            : "3 to 6 digits. Use a free code near its parent group."
        }
      >
        <Input
          {...field("code")}
          placeholder={underBankGroup ? "e.g. 1023" : "e.g. 6081"}
          maxLength={10}
          required
        />
      </Field>
      <Field label="Account name">
        <Input {...field("name")} placeholder="e.g. Staff Welfare" maxLength={120} required />
      </Field>

      {fixedParent ? (
        <>
          <div className="rounded-lg border bg-muted/30 px-3 py-2 sm:col-span-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Parent group
            </p>
            <p className="mt-0.5 text-sm font-medium">
              {fixedParent.code} — {fixedParent.name}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
              {ACCOUNT_TYPE_LABELS[type]} · {ACCOUNT_CLASS_LABELS[classification]}. Type and class
              come from the parent group.
            </p>
          </div>
          <input type="hidden" name="parentId" value={fixedParent.id} />
        </>
      ) : (
        <>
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

          <Field
            label="Parent group"
            hint="Optional. Must be a group account in the same type and class."
          >
            <SearchableSelect
              name="parentId"
              value={values.parentId}
              onChange={onParentChange}
              options={groups.map((g) => ({
                value: g.id,
                label: `${g.code} — ${g.name}`,
                keywords: `${g.code} ${g.name}`,
              }))}
              placeholder="None (top level)"
              searchPlaceholder="Search group code or name..."
            />
          </Field>
        </>
      )}

      <div
        className={
          fixedParent ? "flex flex-col gap-2 sm:col-span-2" : "flex flex-col gap-2"
        }
      >
        <span className="text-xs font-medium leading-none">Normal balance</span>
        <div className="flex h-9 items-center">
          <Badge variant="secondary">
            {normalBalanceFor(classification) === "DEBIT" ? "Debit (Dr)" : "Credit (Cr)"} — from
            group
          </Badge>
        </div>
      </div>

      <Field label="Description" className="sm:col-span-2">
        <Textarea {...field("description")} rows={2} maxLength={300} placeholder="Optional note" />
      </Field>

      <div className="space-y-3 rounded-lg border bg-muted/20 p-3 sm:col-span-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Account flags
        </p>
        <div className="flex flex-col gap-2.5">
          <CheckboxField
            label="Group account"
            description="Header only. Groups hold child groups and ledgers and cannot take postings."
            name="isGroupDisplay"
            checked={isGroup}
            onChange={() => undefined}
            disabled
          />
          {isAssetLedger && (
            <>
              <CheckboxField
                label="Till account"
                description="Cash drawer ledger for POS till sessions. Use only for the main till ledger (1000)."
                name="isTill"
                checked={isTill}
                onChange={setIsTill}
              />
              <CheckboxField
                label="Cash account"
                description="Cash or cash equivalent. Counts in cash-flow cash balances and till transfers."
                name="isCash"
                checked={isCash}
                onChange={setIsCash}
              />
              <CheckboxField
                label="Bank account"
                description={bankDescription}
                name="isBank"
                checked={isBank || underBankGroup}
                onChange={setIsBank}
                disabled={underBankGroup}
              />
            </>
          )}
          {!isGroup && type !== "ASSET" && (
            <p className="text-[11px] leading-snug text-muted-foreground">
              Cash, Bank and Till flags are available for Asset ledgers only.
            </p>
          )}
          <CheckboxField
            label="Active"
            description="Inactive accounts keep old postings and reports but stay hidden from new entry pickers."
            name="active"
            checked={active}
            onChange={setActive}
          />
        </div>

        {showBankFields && (
          <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground sm:col-span-2">
              Bank account details
            </p>
            <Field label="Bank / wallet name">
              <Input
                {...field("bankName")}
                placeholder="e.g. Nabil Bank"
                maxLength={120}
                required={showBankFields}
              />
            </Field>
            <Field label="Account number / merchant ID">
              <Input
                {...field("bankAccountNumber")}
                placeholder="e.g. 01234567890123"
                maxLength={60}
                required={showBankFields}
              />
            </Field>
            <Field label="Bank account type">
              <Select
                name="bankType"
                value={bankType}
                onChange={(e) => setBankType(e.target.value)}
              >
                {BANK_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {BANK_TYPE_LABELS[t]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Branch">
              <Input {...field("bankBranch")} placeholder="e.g. New Road" maxLength={120} />
            </Field>
            <p className="text-[11px] leading-snug text-muted-foreground sm:col-span-2">
              The ledger name is also the bank display name. You can edit more bank details in
              Masters &gt; Bank Accounts.
            </p>
          </div>
        )}
      </div>

      <FormError error={state.error} />

      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton>
          {mode === "edit" ? "Save changes" : mode === "group" ? "Create group" : "Create ledger"}
        </SubmitButton>
        <Button asChild variant="outline">
          <Link href="/accounts">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
