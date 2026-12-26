"use client";

import { useState, type ChangeEvent } from "react";

type FieldElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Small controlled-form helper so entered values survive a validation error. */
export function useFormValues<T extends Record<string, string>>(initial: T) {
  const [values, setValues] = useState<T>(initial);

  const field = (key: keyof T) => ({
    name: String(key),
    value: values[key] ?? "",
    onChange: (e: ChangeEvent<FieldElement>) => {
      const value = e.target.value;
      setValues((v) => ({ ...v, [key]: value }));
    },
  });

  return { values, setValues, field };
}
