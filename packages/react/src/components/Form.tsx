import React, { FormEvent, FormEventHandler, MutableRefObject, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dictionary, FileUploadItem, FormLocalizations, FormPage, Nullable, VersionStatus } from '../models';
import { Api, DEFAULT_LANGUAGE, Errors, Fields, Form, Progress, Rules } from '../state';
import { getFileValue, isFileField, isMultipleFileField, restoreFileItems } from '../state/files';
import { getPageTitle } from '../state/localisations';
import { getFormSubmitContext } from '../state/submit-context';
import { FormConfirmation } from './FormConfirmation';
import { FormLoader } from './FormLoader';
import { DEFAULT_LOCALIZATIONS, FormRenderContextProvider, mergeLocalizations, useUploadContext, useUploadProgress } from './FormRenderContext';
import { FileUploadManager, useFileUploads } from './useFileUploads';
import {
    FormHistory,
    FormState,
    isCurrentHistoryState,
    isValidHistoryState,
    PatchFormState,
    SetFormState,
    toHistoryState,
    useFormHtmlId,
    useFormState
} from './form-state';
import { FormProps, SetFocussed, SetValue } from './models';

export function ContensisForm(props: FormProps) {
    const [isClient, setIsClient] = useState(false);
    useEffect(() => setIsClient(true), []);
    return isClient ? <ClientFormContainer {...props} /> : null;
}

/** Validates page fields before allowing navigation, ignoring file fields that are still uploading */
function validatePage(
    page: FormPage,
    value: Dictionary<unknown>,
    language: string,
    localizations: FormLocalizations,
    uploadManager: Nullable<FileUploadManager>
) {
    const fields = page.fields.filter((field) => !uploadManager?.hasActiveUploadsForField(field.id));
    return Form.validateFields(fields, value, language, localizations);
}

function ClientFormContainer(props: FormProps) {
    const {
        apiUrl,
        disabled,
        error,
        formId,
        headingLevel,
        language,
        loading,
        localizations: localizationOverrides,
        showTitle,
        projectId,
        versionStatus,
        onLoadError,
        onPopulate,
        onSubmit,
        onSubmitError,
        onSubmitSuccess
    } = props;

    const [localizations, setLocalizations] = useState(DEFAULT_LOCALIZATIONS);
    const [formState, setFormState, patchFormState] = useFormState();

    const { errors, form, pageIndex, value } = formState;
    const valueRef = useRef<Dictionary<unknown>>(value);
    valueRef.current = value;
    const submittingRef = useRef(false);

    const pages: FormPage[] = useMemo(() => Form.getPages(form), [form]);
    const pageCount = pages.length;
    const currentPage = pages[pageIndex];
    const currentPageHasError = Form.pageHasErrors(currentPage, errors);

    const setValue = (id: string, value: unknown) => {
        const field = form?.fields.find((f) => f.id === id);
        if (field) {
            valueRef.current = { ...valueRef.current, [id]: value };
            setFormState((prev) => {
                const fieldErrors = Fields.validate(field, value, form?.language || DEFAULT_LANGUAGE, localizations);
                const newValue = { ...prev.value, [id]: value };
                const newErrors = { ...prev.errors, [id]: fieldErrors };
                const newShowErrors = prev.showErrors && Form.pageHasErrors(currentPage, newErrors);
                return {
                    ...prev,
                    value: newValue,
                    errors: newErrors,
                    showErrors: newShowErrors,
                    isDirty: true
                };
            });
        }
    };

    const setInputValue = (id: string, value: unknown) => {
        const field = form?.fields.find((f) => f.id === id);
        if (field) {
            setFormState((prev) => ({
                ...prev,
                inputValue: { ...prev.inputValue, [id]: value }
            }));
        }
    };

    const { manager: uploadManager, progress: uploadProgress } = useFileUploads({
        apiUrl: apiUrl || null,
        projectId,
        formId,
        form,
        localizations,
        value,
        setValue,
        setInputValue
    });

    useEffect(() => {
        async function loadForm(signal: AbortSignal) {
            const params = { apiUrl: apiUrl || '', projectId, formId, language: language || null, versionStatus: versionStatus || 'published' };
            uploadManager.clear();
            try {
                const form = await Api.getForm(params, signal);

                const localizations = mergeLocalizations(localizationOverrides, form);
                setLocalizations(localizations);

                let { initialValue, originallyStartedAt, fileRefs } = Form.getInitialValue(form, localizations);

                initialValue = await (onPopulate ? onPopulate(initialValue, form) : initialValue);

                const restoredItems: Dictionary<FileUploadItem[]> = {};
                Object.keys(fileRefs || {}).forEach((fieldId) => {
                    const field = form.fields.find((current) => current.id === fieldId);
                    if (!field || !isFileField(field)) {
                        return;
                    }
                    const multiple = isMultipleFileField(field);
                    const refs = fileRefs?.[fieldId] || [];
                    const items = restoreFileItems(multiple ? refs : refs.slice(0, 1));
                    if (!items.length) {
                        return;
                    }
                    restoredItems[fieldId] = items;
                    initialValue = { ...initialValue, [fieldId]: getFileValue(items, multiple) };
                    uploadManager.restore(fieldId, items);
                });

                const initialInputValue = Form.getInputValue(form, initialValue);
                Object.keys(restoredItems).forEach((fieldId) => {
                    initialInputValue[fieldId] = restoredItems[fieldId];
                });
                const initialErrors = Form.validate(form, initialValue, localizations);
                valueRef.current = initialValue;

                patchFormState({
                    form,
                    isLoading: false,
                    apiError: null,
                    pageIndex: 0,
                    isInitialPageLoad: true,
                    value: initialValue,
                    inputValue: initialInputValue,
                    showErrors: false,
                    errors: initialErrors,
                    originallyStartedAt
                });
            } catch (apiError) {
                if (!signal.aborted) {
                    if (onLoadError) {
                        onLoadError(apiError, params);
                    }
                    patchFormState({
                        isLoading: false,
                        apiError
                    });
                }
            }
        }

        patchFormState({ isLoading: true });
        const controller = new AbortController();
        loadForm(controller.signal);
        return () => {
            controller.abort();
        };
    }, [apiUrl, projectId, formId, language, versionStatus, localizationOverrides, uploadManager]);

    const onFormSubmit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!form || submittingRef.current) {
            return;
        }

        const isLastPage = !!pageCount && pageIndex === pageCount - 1;
        // Blocking a Next or Submit we count the attempt and this allows the validation summary to take focus each time
        const block = (updates: Partial<FormState>) => setFormState((prev) => ({ ...prev, ...updates, blockedAttempts: prev.blockedAttempts + 1 }));

        if (!isLastPage) {
            const latestErrors = validatePage(currentPage, valueRef.current, form.language, localizations, uploadManager);
            const hasPageErrors = Form.pageHasErrors(currentPage, latestErrors);
            if (hasPageErrors || uploadManager?.hasBlockingFileErrors()) {
                block({ errors: latestErrors, showErrors: true });
                return;
            }
            setFormState((prev) => ({
                ...prev,
                errors: latestErrors,
                showErrors: false,
                pageIndex: prev.pageIndex + 1,
                isInitialPageLoad: false
            }));
            return;
        }

        if (uploadManager?.hasActiveUploads()) {
            block({ showErrors: false, submitWait: true });
            return;
        }

        const latestValue = valueRef.current;
        const latestErrors = Form.validate(form, latestValue, localizations);

        if (uploadManager?.hasBlockingFileErrors()) {
            block({ errors: latestErrors, showErrors: true });
            return;
        }

        if (Form.pageHasErrors(currentPage, latestErrors)) {
            block({ errors: latestErrors, showErrors: true });
            return;
        }

        const invalidPageIndex = pages.findIndex((page) => Form.pageHasErrors(page, latestErrors));
        if (invalidPageIndex >= 0) {
            // Keep first-field autofocus off on that page so the summary keeps focus.
            block({
                errors: latestErrors,
                showErrors: true,
                pageIndex: invalidPageIndex,
                isInitialPageLoad: true
            });
            return;
        }

        submittingRef.current = true;
        patchFormState({ errors: latestErrors, showErrors: false, isSubmitting: true });
        try {
            const formResponse = await (onSubmit ? onSubmit(latestValue, form) : latestValue);
            if (!formResponse) {
                return;
            }

            if (form.properties?.context?.enabled) {
                formResponse.sys = { context: getFormSubmitContext(form) };
            }

            const result = await Api.saveFormResponse({
                apiUrl: apiUrl || '',
                projectId,
                formId,
                language: language || null,
                versionStatus: versionStatus || 'published',
                formVersionNo: form?.version?.versionNo || '',
                captcha: form?.properties?.captcha,
                formResponse
            });
            const success = await (onSubmitSuccess ? onSubmitSuccess(result, form) : true);
            Progress.reset(form);
            uploadManager?.reset();
            if (success) {
                if (Rules.isConfirmationRuleReturnUri(result?.confirmation)) {
                    window.location.assign(result.confirmation.link.sys.uri);
                } else {
                    patchFormState({
                        isSubmitted: true,
                        formResponse: result.form,
                        confirmationRule: result.confirmation
                    });
                }
            }
        } catch (e) {
            const handleSubmitError = await (onSubmitError ? onSubmitError(e, form) : true);
            if (handleSubmitError) {
                Errors.handleError(e);
                patchFormState({ apiError: e });
            }
        } finally {
            submittingRef.current = false;
            patchFormState({ isSubmitting: false });
        }
    };

    const setFocussed = (_id: string, _focussed: boolean) => {
        // setFocussed((prev) => {
        //     if (focussed) {
        //         return id;
        //     } else if (prev === id) {
        //         return '';
        //     }
        //     return prev;
        // });
    };

    const previousPage = () => {
        setFormState((prev) => ({
            ...prev,
            pageIndex: Math.max(prev.pageIndex - 1, 0),
            isInitialPageLoad: false
        }));
    };

    return (
        <FormRenderContextProvider
            language={form?.language || language}
            headingLevel={headingLevel}
            localizations={localizations}
            uploadManager={uploadManager}
            uploadProgress={uploadProgress}
        >
            <ClientForm
                apiUrl={apiUrl}
                currentPage={currentPage}
                currentPageHasError={currentPageHasError}
                disabled={disabled}
                formId={formId}
                formState={formState}
                language={language}
                loading={loading}
                localizations={localizations}
                showTitle={showTitle || false}
                pageCount={pageCount}
                pages={pages}
                projectId={projectId}
                versionStatus={versionStatus}
                error={error}
                patchFormState={patchFormState}
                setFormState={setFormState}
                setFocussed={setFocussed}
                setInputValue={setInputValue}
                setValue={setValue}
                onFormSubmit={onFormSubmit}
                previousPage={previousPage}
            />
        </FormRenderContextProvider>
    );
}

type ClientFormProps = {
    apiUrl: Nullable<string>;
    currentPage: FormPage;
    currentPageHasError: boolean;
    disabled: ReactNode;
    formId: string;
    formState: FormState;
    language: Nullable<string>;
    loading: ReactNode;
    localizations: FormLocalizations;
    showTitle: boolean;
    pageCount: number;
    pages: FormPage[];
    projectId: string;
    versionStatus: undefined | VersionStatus;
    error: undefined | ((error: unknown) => ReactNode);
    patchFormState: PatchFormState;
    setFormState: SetFormState;
    setFocussed: SetFocussed;
    setInputValue: SetValue;
    setValue: SetValue;
    onFormSubmit: FormEventHandler<HTMLFormElement>;
    previousPage: () => void;
};

function ClientForm({
    apiUrl,
    currentPage,
    currentPageHasError,
    disabled,
    error,
    formId,
    formState,
    language,
    loading,
    localizations,
    showTitle,
    pageCount,
    pages,
    projectId,
    versionStatus,
    patchFormState,
    setFormState,
    setFocussed,
    setInputValue,
    setValue,
    onFormSubmit,
    previousPage
}: ClientFormProps) {
    // todo: this has an issue in that form error messages are always using the default rather than the value specified in the form localisations
    //const { localizations: defaultLocalizations } = useContext(FormRenderContext);
    //const [formState, setFormState, patchFormState] = useFormState();
    const formHtmlId = useFormHtmlId(formId);
    const { manager: uploadManager } = useUploadContext();

    const {
        defaultPageTitle,
        isLoading,
        apiError,
        form,
        pageIndex,
        isInitialPageLoad,
        value,
        inputValue,
        confirmationRule,
        formResponse,
        showErrors,
        errors,
        isDirty,
        isSubmitted,
        originallyStartedAt
    } = formState;
    const valueRef = useRef(value);
    valueRef.current = value;
    const pendingFocusFieldRef = useRef<Nullable<string>>(null);
    const isUploading = useUploadProgress('isUploading');

    useEffect(() => {
        if (formState.submitWait && !isUploading && !formState.isSubmitting) {
            patchFormState({ submitWait: false });
        }
    }, [formState.submitWait, formState.isSubmitting, isUploading, patchFormState]);

    const inputRefs = useMemo(() => Fields.reduceFields(form, (): MutableRefObject<any> => ({ current: undefined })), [form]);

    // Error-summary links can target a field on another page: switch page, then focus once its ref mounts.
    const onNavigateToField = (fieldId: string) => {
        const targetPageIndex = pages.findIndex((page) => page.fields.some((field) => field.id === fieldId));
        if (targetPageIndex < 0) {
            return;
        }
        if (targetPageIndex === pageIndex) {
            inputRefs[fieldId]?.current?.focus();
            return;
        }
        pendingFocusFieldRef.current = fieldId;
        // Treat field navigation as on initial load, keeping the page's first-field autofocus off to retain this field's focus.
        patchFormState({ pageIndex: targetPageIndex, isInitialPageLoad: true });
    };

    useEffect(() => {
        const fieldId = pendingFocusFieldRef.current;
        if (!fieldId || !inputRefs[fieldId]?.current) {
            return;
        }
        pendingFocusFieldRef.current = null;
        inputRefs[fieldId]?.current?.focus();
    }, [pageIndex, inputRefs]);

    const pageTitle = getPageTitle(defaultPageTitle, currentPage?.title, currentPage?.pageNo, pageCount, showErrors && currentPageHasError, localizations);

    useEffect(() => {
        document.title = pageTitle;
    }, [pageTitle]);

    useEffect(() => {
        if (form && isDirty && !isSubmitted) {
            Progress.autoSave(form, value, originallyStartedAt);
        }
    }, [form, value, isDirty, isSubmitted, originallyStartedAt]);

    /** Push an entry to the history stack so we can recall the previous state when navigating back and forward */
    useEffect(() => {
        const newState = toHistoryState(currentPage?.id, pageIndex);
        if (isValidHistoryState(newState) && !isCurrentHistoryState(newState)) {
            if (!isValidHistoryState(window.history.state)) {
                // Replace current history state with the initial form state when
                // the form initially renders to prevent a duplicate history entry
                window.history.replaceState(newState, '');
            } else {
                // Push state to history when changing pages so we can navigate back and forward
                window.history.pushState(newState, '');
            }
        }
    }, [pageIndex, currentPage]);

    const onPopState = useCallback(
        function (e: PopStateEvent) {
            if (isValidHistoryState(e.state)) {
                const newState = e.state as FormHistory;
                const newPage = pages[newState.pageIndex];
                if (newPage) {
                    if (newState.pageIndex < pageIndex) {
                        // back
                        patchFormState({
                            showErrors: false,
                            pageIndex: newState.pageIndex,
                            isInitialPageLoad: false
                        });
                    } else if (newState.pageIndex > pageIndex) {
                        // forward
                        const latestErrors = validatePage(currentPage, valueRef.current, form?.language || DEFAULT_LANGUAGE, localizations, uploadManager);
                        if (Form.pageHasErrors(currentPage, latestErrors) || uploadManager?.hasBlockingFileErrors()) {
                            // current page not valid, or a file attachment on another page must be resolved first
                            patchFormState({ errors: latestErrors, showErrors: true });
                        } else {
                            setFormState((prev) => ({
                                ...prev,
                                showErrors: false,
                                pageIndex: prev.pageIndex + 1,
                                isInitialPageLoad: false
                            }));
                        }
                    }
                }
            }
        },
        [pageIndex, pages, currentPage, uploadManager, form, localizations]
    );

    useEffect(() => {
        const fn = onPopState;
        window.addEventListener('popstate', fn);
        return () => {
            window.removeEventListener('popstate', fn);
        };
    }, [onPopState]);

    return (
        <div className="contensis-form">
            <div className="form">
                {!confirmationRule ? (
                    <FormLoader
                        apiUrl={apiUrl}
                        projectId={projectId}
                        formId={formId}
                        language={language}
                        versionStatus={versionStatus}
                        loading={loading}
                        disabled={disabled}
                        error={error}
                        formHtmlId={formHtmlId}
                        isLoading={isLoading}
                        apiError={apiError}
                        form={form}
                        pageIndex={pageIndex}
                        pageCount={pageCount}
                        currentPage={currentPage}
                        formValue={value}
                        formInputValue={inputValue}
                        showErrors={showErrors}
                        showTitle={showTitle}
                        showDescription={showTitle}
                        formErrors={errors}
                        inputRefs={inputRefs}
                        hasFocus={!isInitialPageLoad}
                        setValue={setValue}
                        setInputValue={setInputValue}
                        setFocussed={setFocussed}
                        previousPage={previousPage}
                        onFormSubmit={onFormSubmit}
                        submitWait={formState.submitWait}
                        blockedAttempts={formState.blockedAttempts}
                        onNavigateToField={onNavigateToField}
                    />
                ) : null}
                {!!confirmationRule && !!formResponse ? <FormConfirmation rule={confirmationRule} formResponse={formResponse} /> : null}
            </div>
        </div>
    );
}
