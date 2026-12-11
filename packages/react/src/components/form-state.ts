import { useMemo, useState } from 'react';
import { ConfirmationRuleReturn, Dictionary, FormContentType, FormResponse, Nullable, ValidationError } from '../models';

export type FormState = {
    defaultPageTitle: string;
    isLoading: boolean;
    apiError: unknown;
    form: Nullable<FormContentType>;
    pageIndex: number;
    isInitialPageLoad: boolean;

    value: Dictionary<unknown>;
    inputValue: Dictionary<unknown>;

    confirmationRule: Nullable<ConfirmationRuleReturn>;
    formResponse: Nullable<FormResponse>;

    showErrors: boolean;
    errors: Dictionary<Nullable<Dictionary<ValidationError>>>;
    isDirty: boolean;
    isSubmitted: boolean;
    isSubmitting: boolean;
    /** Set when a submit attempt is blocked by active file uploads; renders a wait message in the validation summary */
    submitWait: boolean;
    /** Increments when a Next or Submit is blocked so the validation summary knows to take focus */
    blockedAttempts: number;
    originallyStartedAt: Nullable<string>;
};

export type SetFormState = React.Dispatch<React.SetStateAction<FormState>>;

export type PatchFormState = React.Dispatch<Partial<FormState>>;

function initialFormState(): FormState {
    return {
        defaultPageTitle: document.title,
        isLoading: true,
        apiError: null,
        form: null,
        pageIndex: 0,
        isInitialPageLoad: true,
        value: {},
        inputValue: {},
        confirmationRule: null,
        formResponse: null,
        showErrors: false,
        errors: {},
        isDirty: false,
        isSubmitted: false,
        isSubmitting: false,
        submitWait: false,
        blockedAttempts: 0,
        originallyStartedAt: null,
    };
}

export function useFormState(): [FormState, SetFormState, PatchFormState] {
    const [formState, setFormState] = useState(initialFormState);
    const patchFormState = function (updates: Partial<FormState>) {
        setFormState((prev) => ({
            ...prev,
            ...updates
        }));
    };
    return [formState, setFormState, patchFormState];
}

export type FormHistory = { pageId: string; pageIndex: number };

export function toHistoryState(pageId: string, pageIndex: number): FormHistory {
    return { pageId, pageIndex };
}

export function isValidHistoryState(state: FormHistory) {
    return !!state?.pageId && typeof state?.pageIndex === 'number';
}

export function isCurrentHistoryState(state: FormHistory, windowState: FormHistory = window.history.state) {
    if (isValidHistoryState(state) && isValidHistoryState(windowState)) {
        return state.pageId === windowState.pageId && state.pageIndex === windowState.pageIndex;
    }
    return false;
}

export function useFormHtmlId(formId: string) {
    return useMemo(() => {
        window.CONTENSIS_FORMS = window.CONTENSIS_FORMS || {};
        window.CONTENSIS_FORMS.formCounter = window.CONTENSIS_FORMS.formCounter || 1;
        const counter = window.CONTENSIS_FORMS.formCounter++;
        return `contensis-form-${formId}-${counter}`;
    }, [formId]);
}
