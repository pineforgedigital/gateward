"use client";

import {
  forwardRef,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { CheckIcon, EyeIcon, EyeOffIcon } from "@/components/ui/icons";

export interface FieldWrapperProps {
  id: string;
  label?: ReactNode;
  labelAction?: ReactNode;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}

export function FieldWrapper({
  id,
  label,
  labelAction,
  hint,
  error,
  required,
  children,
  className = "",
}: FieldWrapperProps) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      {(label || labelAction) && (
        <div className="flex items-center justify-between gap-2">
          {label ? (
            <label
              htmlFor={id}
              className="block text-xs font-medium text-fg-secondary"
            >
              {label}
              {required ? (
                <span aria-hidden="true" className="ml-1 text-danger-fg">
                  *
                </span>
              ) : null}
            </label>
          ) : (
            <span />
          )}
          {labelAction ? <div className="text-xs">{labelAction}</div> : null}
        </div>
      )}

      {children}

      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-danger-fg">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const BASE_CONTROL_CLASSES =
  "rounded-lg border bg-surface text-fg shadow-2xs placeholder:text-muted/75 transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:opacity-60";

function buildControlSizeClasses(
  className: string,
  defaultPy: "py-2" | "py-2.5",
  monospace = false,
): string {
  const tokens: string[] = [];
  if (!/(?:^|\s)w-/.test(className)) {
    tokens.push("w-full");
  }
  if (!/(?:^|\s)(?:px-|p-)/.test(className)) {
    tokens.push("px-3.5");
  }
  if (!/(?:^|\s)(?:py-|p-)/.test(className)) {
    tokens.push(defaultPy);
  }
  if (!monospace && !/(?:^|\s)text-(?:xs|sm|base|lg|xl|\[)/.test(className)) {
    tokens.push("text-sm");
  }
  return tokens.join(" ");
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: ReactNode;
  labelAction?: ReactNode;
  hint?: string;
  error?: string;
  monospace?: boolean;
  showPasswordToggle?: boolean;
  wrapperClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    id,
    type = "text",
    label,
    labelAction,
    hint,
    error,
    monospace = false,
    showPasswordToggle = true,
    required,
    className = "",
    wrapperClassName = "",
    ...rest
  },
  ref,
) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const [revealPassword, setRevealPassword] = useState(false);

  const isPasswordField = type === "password" && showPasswordToggle;
  const resolvedType = isPasswordField
    ? revealPassword
      ? "text"
      : "password"
    : type;

  const describedBy = error
    ? `${fieldId}-error`
    : hint
      ? `${fieldId}-hint`
      : undefined;

  const control = (
    <div className={label || labelAction || hint || error ? "relative" : `relative ${wrapperClassName}`.trim()}>
      <input
        ref={ref}
        id={fieldId}
        type={resolvedType}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={describedBy}
        className={`${BASE_CONTROL_CLASSES} ${buildControlSizeClasses(className, "py-2", monospace)} ${
          error
            ? "border-danger focus:border-danger focus:ring-danger/15"
            : "border-border focus:border-accent"
        } ${monospace ? "font-mono text-xs sm:text-sm" : ""} ${
          isPasswordField ? "pr-10" : ""
        } ${className}`}
        {...rest}
      />
      {isPasswordField && (
        <button
          type="button"
          disabled={rest.disabled}
          onClick={() => setRevealPassword((prev) => !prev)}
          aria-label={revealPassword ? "Hide password" : "Show password"}
          className="absolute inset-y-0 right-0 flex cursor-pointer items-center px-3 text-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-45"
        >
          {revealPassword ? (
            <EyeOffIcon className="h-4 w-4" />
          ) : (
            <EyeIcon className="h-4 w-4" />
          )}
        </button>
      )}
    </div>
  );

  if (!label && !labelAction && !hint && !error) {
    return control;
  }

  return (
    <FieldWrapper
      id={fieldId}
      label={label}
      labelAction={labelAction}
      hint={hint}
      error={error}
      required={required}
      className={wrapperClassName}
    >
      {control}
    </FieldWrapper>
  );
});

export interface TextareaProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode;
  labelAction?: ReactNode;
  hint?: string;
  error?: string;
  monospace?: boolean;
  wrapperClassName?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea(
    {
      id,
      label,
      labelAction,
      hint,
      error,
      monospace = false,
      required,
      className = "",
      wrapperClassName = "",
      ...rest
    },
    ref,
  ) {
    const generatedId = useId();
    const fieldId = id ?? generatedId;
    const describedBy = error
      ? `${fieldId}-error`
      : hint
        ? `${fieldId}-hint`
        : undefined;

    const control = (
      <textarea
        ref={ref}
        id={fieldId}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={describedBy}
        className={`${BASE_CONTROL_CLASSES} ${buildControlSizeClasses(className, "py-2.5", monospace)} ${
          error
            ? "border-danger focus:border-danger focus:ring-danger/15"
            : "border-border focus:border-accent"
        } ${monospace ? "font-mono text-xs sm:text-sm" : ""} ${className}`}
        {...rest}
      />
    );

    if (!label && !labelAction && !hint && !error) {
      return control;
    }

    return (
      <FieldWrapper
        id={fieldId}
        label={label}
        labelAction={labelAction}
        hint={hint}
        error={error}
        required={required}
        className={wrapperClassName}
      >
        {control}
      </FieldWrapper>
    );
  },
);

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: ReactNode;
  labelAction?: ReactNode;
  hint?: string;
  error?: string;
  wrapperClassName?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  {
    id,
    label,
    labelAction,
    hint,
    error,
    required,
    className = "",
    wrapperClassName = "",
    children,
    ...rest
  },
  ref,
) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const describedBy = error
    ? `${fieldId}-error`
    : hint
      ? `${fieldId}-hint`
      : undefined;

  const control = (
    <select
      ref={ref}
      id={fieldId}
      required={required}
      aria-invalid={Boolean(error) || undefined}
      aria-describedby={describedBy}
      className={`${BASE_CONTROL_CLASSES} ${buildControlSizeClasses(className, "py-2", false)} ${
        error
          ? "border-danger focus:border-danger focus:ring-danger/15"
          : "border-border focus:border-accent"
      } ${className}`}
      {...rest}
    >
      {children}
    </select>
  );

  if (!label && !labelAction && !hint && !error) {
    return control;
  }

  return (
    <FieldWrapper
      id={fieldId}
      label={label}
      labelAction={labelAction}
      hint={hint}
      error={error}
      required={required}
      className={wrapperClassName}
    >
      {control}
    </FieldWrapper>
  );
});

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  label: ReactNode;
  description?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled = false,
  id,
  className = "",
}: SwitchProps) {
  const generatedId = useId();
  const switchId = id ?? generatedId;
  const descId = description ? `${switchId}-desc` : undefined;

  return (
    <div className={`flex items-start justify-between gap-4 ${className}`}>
      <div className="space-y-0.5">
        <label
          htmlFor={switchId}
          className={`block text-sm font-medium text-fg ${
            disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
          }`}
        >
          {label}
        </label>
        {description && (
          <p id={descId} className="text-xs leading-relaxed text-muted">
            {description}
          </p>
        )}
      </div>
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={descId}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
          checked
            ? "border-accent bg-accent"
            : "border-border-strong bg-elevated"
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-block h-4 w-4 rounded-full bg-surface shadow-xs transition-transform ${
            checked ? "translate-x-5" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
  description?: string;
  wrapperClassName?: string;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  function Checkbox(
    { id, label, description, checked, className = "", wrapperClassName = "", ...rest },
    ref,
  ) {
    const generatedId = useId();
    const inputId = id ?? generatedId;

    return (
      <label
        htmlFor={inputId}
        className={`flex items-start gap-2.5 text-xs leading-relaxed text-fg-secondary ${
          rest.disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
        } ${wrapperClassName}`}
      >
        <span className="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
          <input
            ref={ref}
            id={inputId}
            type="checkbox"
            checked={checked}
            className={`peer h-4 w-4 cursor-pointer appearance-none rounded border border-border-strong bg-surface checked:border-accent checked:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
            {...rest}
          />
          <CheckIcon className="pointer-events-none absolute h-3 w-3 text-accent-fg opacity-0 peer-checked:opacity-100" />
        </span>
        {(label || description) && (
          <span className="space-y-0.5">
            {label ? <span className="block">{label}</span> : null}
            {description ? (
              <span className="block text-[11px] text-muted">{description}</span>
            ) : null}
          </span>
        )}
      </label>
    );
  },
);
