import { useEffect, useMemo, useRef } from 'react';
import { Dictionary, Field, FileUploadItem, FileUploadProblem, FormContentType, FormLocalizations, Nullable } from '../models';
import { Api, DEFAULT_LANGUAGE, Progress } from '../state';
import {
    applyUploadResponse,
    createFileItem,
    createRejectedFileItem,
    getFileProblems,
    getFileRefsByField,
    getFileValue,
    getSelectionContext,
    hasActiveItems,
    hasBlockingItems,
    hasNewlyExpiredItems,
    isActiveItem,
    isMultipleFileField,
    isSameFileValue,
    markExpiredItems,
    markItemsFailed,
    validateFileSelection
} from '../state/files';
import { SetValue } from './models';

export type FileUploadAnnouncement = {
    message: string;
    /** the status region renders text with this "id" as its `key` attribute, so a duplicate message from a different id can be reliably announced again */
    id: number;
};

export type FileUploadProgress = {
    isUploading: boolean;
    percentages: Dictionary<number>;
    problems: FileUploadProblem[];
    announcement: FileUploadAnnouncement;
};

export type FileUploadProgressSource = {
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => FileUploadProgress;
};

type FileUploadProgressStore = FileUploadProgressSource & {
    set: (progress: FileUploadProgress) => void;
};

export type FileUploadManager = {
    start: (field: Field, files: File[]) => void;
    remove: (fieldId: string, localId: string) => void;
    retry: (fieldId: string, localId: string) => void;
    restore: (fieldId: string, items: FileUploadItem[]) => void;
    /** Stops uploads and removes every row and file value (form load). */
    clear: () => void;
    /** Stops uploads and removes only unfinished (queued or uploading) rows, leaving values untouched (after submit). */
    reset: () => void;
    hasActiveUploads: () => boolean;
    hasActiveUploadsForField: (fieldId: string) => boolean;
    /** Checks expiry from current time and flags lapsed rows. */
    hasBlockingFileErrors: () => boolean;
};

type FileUploadQueueEntry = {
    fieldId: string;
    localId: string;
};

type FileUploadActive = FileUploadQueueEntry & {
    controller: AbortController;
};

type FileUploadsOptions = {
    apiUrl: Nullable<string>;
    projectId: string;
    formId: string;
    form: Nullable<FormContentType>;
    localizations: FormLocalizations;
    value: Nullable<Dictionary<unknown>>;
    setValue: SetValue;
    setInputValue: SetValue;
};

export type FileUploads = {
    manager: FileUploadManager;
    progress: FileUploadProgressSource;
};

export const IDLE_PROGRESS: FileUploadProgress = {
    isUploading: false,
    percentages: {},
    problems: [],
    announcement: { message: '', id: 0 }
};

function isSameProgress(current: FileUploadProgress, next: FileUploadProgress): boolean {
    if (current.isUploading !== next.isUploading || current.announcement !== next.announcement || current.problems.length !== next.problems.length) {
        return false;
    }
    const percentages = Object.keys(current.percentages);
    const nextPercentages = Object.keys(next.percentages);
    if (percentages.length !== nextPercentages.length) {
        return false;
    }
    if (nextPercentages.some((localId) => !(localId in current.percentages))) {
        return false;
    }
    if (percentages.some((localId) => current.percentages[localId] !== next.percentages[localId])) {
        return false;
    }
    return current.problems.every((problem, index) => {
        const nextProblem = next.problems[index];
        return problem.fieldId === nextProblem.fieldId && problem.localId === nextProblem.localId && problem.message === nextProblem.message;
    });
}

function createProgressStore(): FileUploadProgressStore {
    let value = IDLE_PROGRESS;
    const listeners = new Set<() => void>();
    return {
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        getSnapshot: () => value,
        set: (progress: FileUploadProgress) => {
            if (isSameProgress(value, progress)) {
                return;
            }
            value = progress;
            listeners.forEach((listener) => listener());
        }
    };
}

export function useFileUploads(options: FileUploadsOptions): FileUploads {
    const latest = useRef(options);
    latest.current = options;

    const itemsRef = useRef<Dictionary<FileUploadItem[]>>({});
    const queueRef = useRef<FileUploadQueueEntry[]>([]);
    const activeRef = useRef<Nullable<FileUploadActive>>(null);
    const percentagesRef = useRef<Dictionary<number>>({});
    const statusesRef = useRef<Dictionary<FileUploadItem['status']>>({});
    const announcementRef = useRef(IDLE_PROGRESS.announcement);
    const lastRefsRef = useRef('');
    const counterRef = useRef(0);
    const mountedRef = useRef(true);

    const storeRef = useRef<FileUploadProgressStore | null>(null);
    const progress = storeRef.current ?? (storeRef.current = createProgressStore());

    /** Announces uploads starting (queued) and finishing to screen readers (failures are announced separately by the validation summary) */
    function getAnnouncement(allItems: FileUploadItem[]) {
        const { status } = latest.current.localizations.file;
        const statuses: Dictionary<FileUploadItem['status']> = {};
        const messages: string[] = [];
        allItems.forEach((item) => {
            const previous = statusesRef.current[item.localId];
            statuses[item.localId] = item.status;
            if (item.status === 'queued' && previous !== 'queued') {
                messages.push(`${item.name}: ${status.queued}`);
            } else if (item.status === 'complete' && previous === 'uploading') {
                messages.push(`${item.name}: ${status.complete}`);
            }
        });
        statusesRef.current = statuses;
        if (messages.length) {
            announcementRef.current = { message: messages.join('. '), id: announcementRef.current.id + 1 };
        }
        return announcementRef.current;
    }

    function refreshProgress() {
        const allItems = Object.values(itemsRef.current).reduce((prev, items) => [...prev, ...items], [] as FileUploadItem[]);
        const percentages: Dictionary<number> = {};
        allItems.forEach((item) => {
            if (item.status === 'complete') {
                percentages[item.localId] = 100;
            } else if (item.status === 'queued') {
                percentages[item.localId] = 0;
            } else if (item.status === 'uploading') {
                percentages[item.localId] = percentagesRef.current[item.localId] ?? 0;
            }
        });
        progress.set({
            isUploading: !!activeRef.current || queueRef.current.length > 0 || allItems.some(isActiveItem),
            percentages,
            problems: getFileProblems(itemsRef.current, latest.current.form?.fields || [], latest.current.localizations),
            announcement: getAnnouncement(allItems)
        });
    }

    useEffect(() => {
        // Restored rows reach the manager before the form reaches state, so recompute the problem list when it arrives.
        refreshProgress();
    }, [options.form]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            queueRef.current = [];
            const active = activeRef.current;
            activeRef.current = null;
            active?.controller.abort();
        };
    }, []);

    const manager = useMemo<FileUploadManager>(() => {
        function failureMessage() {
            return latest.current.localizations.file.status.error;
        }

        function language() {
            return latest.current.form?.language || DEFAULT_LANGUAGE;
        }

        function getField(fieldId: string) {
            return latest.current.form?.fields.find((field) => field.id === fieldId);
        }

        function getItems(fieldId: string) {
            return itemsRef.current[fieldId] || [];
        }

        function writeFieldValue(fieldId: string, items: FileUploadItem[]) {
            const field = getField(fieldId);
            if (field) {
                const next = getFileValue(items, isMultipleFileField(field));
                const current = latest.current.value?.[fieldId];
                if (!isSameFileValue(current, next)) {
                    latest.current.setValue(fieldId, next);
                }
            }
            latest.current.setInputValue(fieldId, items);
        }

        function setItems(fieldId: string, items: FileUploadItem[]) {
            itemsRef.current = { ...itemsRef.current, [fieldId]: items };
            writeFieldValue(fieldId, items);
        }

        function clearPercent(localId: string) {
            if (!(localId in percentagesRef.current)) {
                return;
            }
            const percentages = { ...percentagesRef.current };
            delete percentages[localId];
            percentagesRef.current = percentages;
        }

        function persist() {
            const form = latest.current.form;
            if (!form?.properties?.autoSaveProgress) {
                return;
            }
            const refs = getFileRefsByField(itemsRef.current);
            const key = JSON.stringify(refs);
            if (key === lastRefsRef.current) {
                return;
            }
            lastRefsRef.current = key;
            Progress.saveFileRefs(form, refs);
        }

        function failUpload(entry: FileUploadQueueEntry) {
            const active = activeRef.current;
            if (!mountedRef.current || active?.fieldId !== entry.fieldId || active.localId !== entry.localId) {
                return;
            }
            activeRef.current = null;
            clearPercent(entry.localId);
            setItems(entry.fieldId, markItemsFailed(getItems(entry.fieldId), [entry.localId], failureMessage()));
            refreshProgress();
            persist();
            pump();
        }

        function completeUpload(entry: FileUploadQueueEntry, uploaded: Parameters<typeof applyUploadResponse>[2]) {
            const active = activeRef.current;
            if (!mountedRef.current || active?.fieldId !== entry.fieldId || active.localId !== entry.localId) {
                return;
            }
            activeRef.current = null;
            clearPercent(entry.localId);
            setItems(entry.fieldId, applyUploadResponse(getItems(entry.fieldId), [entry.localId], uploaded, failureMessage()));
            refreshProgress();
            persist();
            pump();
        }

        function stopActive(fieldId: string) {
            const active = activeRef.current;
            if (active?.fieldId !== fieldId) {
                return;
            }
            activeRef.current = null;
            clearPercent(active.localId);
            active.controller.abort();
        }

        /** One upload request at a time across every field, so a queued request only starts once the active one settles. */
        function pump() {
            if (!mountedRef.current || activeRef.current) {
                return;
            }
            while (queueRef.current.length) {
                const entry = queueRef.current[0];
                queueRef.current = queueRef.current.slice(1);
                const items = getItems(entry.fieldId);
                const item = items.find((current) => current.localId === entry.localId && current.status === 'queued');
                const file = item?.file;
                if (!item || !file) {
                    continue;
                }
                const controller = new AbortController();
                activeRef.current = { fieldId: entry.fieldId, localId: entry.localId, controller };
                percentagesRef.current = { ...percentagesRef.current, [entry.localId]: 0 };
                setItems(
                    entry.fieldId,
                    items.map((current): FileUploadItem => {
                        return current.localId === entry.localId ? { ...current, status: 'uploading', error: undefined } : current;
                    })
                );
                refreshProgress();
                Api.uploadFormFile(
                    { apiUrl: latest.current.apiUrl || '', projectId: latest.current.projectId, formId: latest.current.formId },
                    file,
                    (percent: number) => {
                        const active = activeRef.current;
                        if (!mountedRef.current || active?.fieldId !== entry.fieldId || active.localId !== entry.localId) {
                            return;
                        }
                        percentagesRef.current = { ...percentagesRef.current, [entry.localId]: percent };
                        refreshProgress();
                    },
                    controller.signal
                )
                    .then((uploaded) => completeUpload(entry, uploaded))
                    .catch(() => failUpload(entry));
                return;
            }
            refreshProgress();
        }

        function getRetryResult(field: Field, items: FileUploadItem[], item: FileUploadItem) {
            const file = item.file;
            if (!file) {
                return null;
            }
            const others = items.filter((current) => current.localId !== item.localId);
            const selection = validateFileSelection([file], field, getSelectionContext(others), language(), latest.current.localizations);
            const message = selection.rejected[0]?.message;
            if (message) {
                return {
                    items: items.map((current): FileUploadItem => (current.localId === item.localId ? { ...current, status: 'error', error: message } : current)),
                    queued: false
                };
            }
            const queued: FileUploadItem = {
                ...item,
                status: 'queued',
                error: undefined,
                fileId: undefined,
                expiry: undefined,
                scanState: undefined
            };
            return {
                items: items.map((current): FileUploadItem => (current.localId === item.localId ? queued : current)),
                queued: true
            };
        }

        function start(field: Field, files: File[]) {
            const single = !isMultipleFileField(field);
            const current = getItems(field.id);
            const selection = validateFileSelection(
                files,
                field,
                single ? { count: 0, totalSize: 0 } : getSelectionContext(current),
                language(),
                latest.current.localizations
            );
            const replaceExisting = single && selection.accepted.length > 0;
            if (replaceExisting) {
                queueRef.current = queueRef.current.filter((entry) => entry.fieldId !== field.id);
                stopActive(field.id);
            }
            const next = replaceExisting ? [] : [...current];
            const accepted: FileUploadItem[] = [];
            selection.accepted.forEach((file) => {
                const item = createFileItem(file, `file-${++counterRef.current}`);
                accepted.push(item);
                next.push(item);
            });
            selection.rejected.forEach((rejection) => {
                next.push(createRejectedFileItem(rejection.file, `file-${++counterRef.current}`, rejection.message));
            });
            setItems(field.id, next);
            queueRef.current = [...queueRef.current, ...accepted.map((item) => ({ fieldId: field.id, localId: item.localId }))];
            refreshProgress();
            persist();
            pump();
        }

        function remove(fieldId: string, localId: string) {
            queueRef.current = queueRef.current.filter((entry) => !(entry.fieldId === fieldId && entry.localId === localId));
            const active = activeRef.current;
            if (active?.fieldId === fieldId && active.localId === localId) {
                activeRef.current = null;
                active.controller.abort();
            }
            clearPercent(localId);
            setItems(
                fieldId,
                getItems(fieldId).filter((item) => item.localId !== localId)
            );
            refreshProgress();
            persist();
            pump();
        }

        function retry(fieldId: string, localId: string) {
            const field = getField(fieldId);
            const item = getItems(fieldId).find((current) => current.localId === localId);
            if (!field || !item?.file) {
                return;
            }
            const result = getRetryResult(field, getItems(fieldId), item);
            if (!result) {
                return;
            }
            setItems(fieldId, result.items);
            if (result.queued) {
                queueRef.current = [...queueRef.current, { fieldId, localId }];
                persist();
            }
            refreshProgress();
            pump();
        }

        function restore(fieldId: string, items: FileUploadItem[]) {
            itemsRef.current = { ...itemsRef.current, [fieldId]: items };
            latest.current.setInputValue(fieldId, items);
            refreshProgress();
        }

        /** Empties the queue and aborts the upload in flight. */
        function stopQueue() {
            queueRef.current = [];
            const active = activeRef.current;
            activeRef.current = null;
            active?.controller.abort();
            percentagesRef.current = {};
            lastRefsRef.current = '';
        }

        /** Stops uploads and removes every row and file value (form load). */
        function clear() {
            stopQueue();
            const fieldIds = Object.keys(itemsRef.current);
            itemsRef.current = {};
            fieldIds.forEach((fieldId) => {
                if (getField(fieldId)) {
                    writeFieldValue(fieldId, []);
                } else {
                    latest.current.setInputValue(fieldId, []);
                }
            });
            refreshProgress();
        }

        /**
         * Stops uploads and removes only unfinished (queued or uploading) rows, leaving values untouched (after submit).
         * Submit is held until uploads are finished, a row is unfinished if a file was picked after the submit was in flight.
         */
        function reset() {
            stopQueue();
            Object.keys(itemsRef.current).forEach((fieldId) => {
                const items = getItems(fieldId);
                const settled = items.filter((item) => !isActiveItem(item));
                if (settled.length !== items.length) {
                    // Display state only: writing a value here would let autosave re-save the submitted response.
                    itemsRef.current = { ...itemsRef.current, [fieldId]: settled };
                    latest.current.setInputValue(fieldId, settled);
                }
            });
            refreshProgress();
        }

        function markExpired() {
            let changed = false;
            Object.keys(itemsRef.current).forEach((fieldId) => {
                const items = getItems(fieldId);
                if (!hasNewlyExpiredItems(items)) {
                    return;
                }
                const next = markExpiredItems(items);
                itemsRef.current = { ...itemsRef.current, [fieldId]: next };
                writeFieldValue(fieldId, next);
                changed = true;
            });
            if (changed) {
                refreshProgress();
            }
        }

        function hasActiveUploads() {
            return !!activeRef.current || queueRef.current.length > 0 || Object.keys(itemsRef.current).some((fieldId) => hasActiveItems(getItems(fieldId)));
        }

        function hasActiveUploadsForField(fieldId: string) {
            return hasActiveItems(getItems(fieldId));
        }

        function hasBlockingFileErrors() {
            markExpired();
            return Object.keys(itemsRef.current).some((fieldId) => hasBlockingItems(getItems(fieldId)));
        }

        return {
            start,
            remove,
            retry,
            restore,
            clear,
            reset,
            hasActiveUploads,
            hasActiveUploadsForField,
            hasBlockingFileErrors
        };
    }, []);

    return { manager, progress };
}
