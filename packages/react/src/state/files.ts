import { Dictionary, Field, FileUploadItem, FileUploadProblem, FormLocalizations, Nullable, StoredFileRef, UploadedFile } from '../models';
import { format, formatPlural } from './localisations';

export const MAX_UPLOAD_FILE_SIZE = 104857600;

const FILE_SIZE_UNITS = ['KB', 'MB', 'GB', 'TB'];

export type FileSelectionContext = {
    count: number;
    totalSize: number;
};

export type FileSelectionRejection = {
    file: File;
    message: string;
};

export type FileSelectionResult = {
    accepted: File[];
    rejected: FileSelectionRejection[];
};

export type FileFieldValue = Nullable<{ fileId: string } | { fileId: string }[]>;

export function isFileField(field: Nullable<Field>): boolean {
    return field?.dataFormat === 'fileattachment';
}

export function isMultipleFileField(field: Nullable<Field>): boolean {
    return isFileField(field) && field?.dataType === 'objectArray';
}

function normaliseFileType(type: string): string {
    const trimmed = (type || '').trim();
    if (!trimmed) {
        return '';
    }
    return trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
}

export function formatFileSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 0) {
        return '';
    }
    if (bytes < 1024) {
        return bytes === 1 ? '1 byte' : `${Math.round(bytes)} bytes`;
    }
    let value = bytes;
    let unit = -1;
    while (value >= 1024 && unit < FILE_SIZE_UNITS.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${Math.round(value * 10) / 10} ${FILE_SIZE_UNITS[unit]}`;
}

export function formatFileTypes(types: Nullable<string[]>): string {
    const names = (types || [])
        .map((type) => normaliseFileType(type).replace(/^\./, '').toUpperCase())
        .filter((name) => !!name);
    const unique = names.filter((name, index) => names.indexOf(name) === index);
    if (unique.length <= 1) {
        return unique[0] || '';
    }
    return `${unique.slice(0, -1).join(', ')} or ${unique[unique.length - 1]}`;
}

export function getAccept(types: Nullable<string[]>): undefined | string {
    const accept = (types || []).map(normaliseFileType).filter((type) => !!type);
    return accept.length ? accept.join(',') : undefined;
}

function matchesAllowedTypes(filename: string, types: string[]): boolean {
    const lower = (filename || '').toLowerCase();
    return types
        .map(normaliseFileType)
        .filter((type) => !!type)
        .some((type) => lower.endsWith(type.toLowerCase()));
}

function getCustomMessage(validation: Nullable<{ message?: Nullable<string> }>): string {
    return typeof validation?.message === 'string' && validation.message !== '' ? validation.message : '';
}

export function getFileItems(value: unknown): FileUploadItem[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.filter((item): item is FileUploadItem => {
        return !!item && typeof item === 'object' && typeof item.localId === 'string' && typeof item.name === 'string';
    });
}

export function getSelectionContext(items: FileUploadItem[]): FileSelectionContext {
    return items.reduce(
        (prev, item) => {
            if (item.status === 'queued' || item.status === 'uploading' || item.status === 'complete') {
                return { count: prev.count + 1, totalSize: prev.totalSize + (item.size || 0) };
            }
            return prev;
        },
        { count: 0, totalSize: 0 } as FileSelectionContext
    );
}

export function validateFileSelection(
    files: File[],
    field: Field,
    existing: FileSelectionContext,
    language: string,
    localizations: FormLocalizations
): FileSelectionResult {
    const validations = field.validations || {};
    const multiple = isMultipleFileField(field);
    const allowedTypes = validations.allowedFileTypes?.types;
    const maxFileSize = validations.maxFileSize?.value;
    const maxTotalFileSize = validations.maxTotalFileSize?.value;
    const maxCount = validations.maxCount?.value;

    const accepted: File[] = [];
    const rejected: FileSelectionRejection[] = [];
    let count = existing.count;
    let totalSize = existing.totalSize;

    files.forEach((file) => {
        const size = file.size || 0;

        if (size === 0) {
            rejected.push({ file, message: format(localizations.file.validation.emptyFile, field.name) });
            return;
        }
        /* This validation is a hard cap in the forms package for the maximum allowed size of a single file */
        if (size > MAX_UPLOAD_FILE_SIZE) {
            rejected.push({
                file,
                message: format(localizations.file.validation.maxUploadSize, field.name, formatFileSize(MAX_UPLOAD_FILE_SIZE))
            });
            return;
        }
        if (typeof maxFileSize === 'number' && size > maxFileSize) {
            rejected.push({
                file,
                message: getCustomMessage(validations.maxFileSize) || format(localizations.file.validation.maxFileSize, field.name, formatFileSize(maxFileSize))
            });
            return;
        }
        if (allowedTypes?.length && !matchesAllowedTypes(file.name, allowedTypes)) {
            rejected.push({
                file,
                message: getCustomMessage(validations.allowedFileTypes) || format(localizations.file.validation.allowedFileTypes, field.name, formatFileTypes(allowedTypes))
            });
            return;
        }
        if (multiple && typeof maxCount === 'number' && count >= maxCount) {
            rejected.push({
                file,
                message:
                    getCustomMessage(validations.maxCount) ||
                    formatPlural(language, maxCount, localizations.validation.maxCount, field.name, maxCount)
            });
            return;
        }
        if (multiple && typeof maxTotalFileSize === 'number' && totalSize + size > maxTotalFileSize) {
            rejected.push({
                file,
                message:
                    getCustomMessage(validations.maxTotalFileSize) ||
                    format(localizations.file.validation.maxTotalFileSize, field.name, formatFileSize(maxTotalFileSize))
            });
            return;
        }

        accepted.push(file);
        count += 1;
        totalSize += size;
    });

    return { accepted, rejected };
}

export function createFileItem(file: File, localId: string): FileUploadItem {
    return {
        localId,
        name: file.name,
        size: file.size,
        type: file.type || '',
        status: 'queued',
        file
    };
}

export function createRejectedFileItem(file: File, localId: string, error: string): FileUploadItem {
    return {
        localId,
        name: file.name,
        size: file.size,
        type: file.type || '',
        status: 'error',
        error
    };
}

export function applyUploadResponse(items: FileUploadItem[], batchIds: string[], uploaded: UploadedFile[], failedMessage: string): FileUploadItem[] {
    const batch = batchIds.map((id) => items.find((item) => item.localId === id)).filter((item): item is FileUploadItem => !!item);
    const remaining = [...uploaded];
    const matches = new Map<string, UploadedFile>();

    batch.forEach((item) => {
        const index = remaining.findIndex((file) => file?.properties?.filename === item.name && file?.properties?.fileSize === item.size);
        if (index >= 0) {
            matches.set(item.localId, remaining.splice(index, 1)[0]);
        }
    });

    batch
        .filter((item) => !matches.has(item.localId))
        .forEach((item) => {
            const next = remaining.shift();
            if (next) {
                matches.set(item.localId, next);
            }
        });

    return items.map((item) => {
        if (batchIds.indexOf(item.localId) < 0) {
            return item;
        }
        const uploadedFile = matches.get(item.localId);
        if (!uploadedFile?.id) {
            return { ...item, status: 'error', error: failedMessage };
        }
        return {
            ...item,
            status: 'complete',
            file: undefined,
            fileId: uploadedFile.id,
            expiry: uploadedFile.expiry,
            scanState: uploadedFile.scanState,
            error: undefined
        };
    });
}

export function getFileValue(items: FileUploadItem[], multiple: boolean): FileFieldValue {
    const completed = items.filter((item) => item.status === 'complete' && !!item.fileId).map((item) => ({ fileId: item.fileId as string }));
    if (!completed.length) {
        return null;
    }
    return multiple ? completed : completed[0];
}

export function getFileRefs(items: FileUploadItem[]): StoredFileRef[] {
    const now = Date.now();
    return items
        .filter((item) => item.status === 'complete' && !!item.fileId && !!item.expiry && !isExpired(item.expiry, now))
        .map((item) => ({
            fileId: item.fileId as string,
            filename: item.name,
            size: item.size,
            mimeType: item.type,
            expiry: item.expiry as string,
            scanState: item.scanState || 'pending'
        }));
}

export function getFileRefsByField(itemsByField: Dictionary<FileUploadItem[]>): Dictionary<StoredFileRef[]> {
    return Object.keys(itemsByField).reduce((prev, fieldId) => {
        const refs = getFileRefs(itemsByField[fieldId]);
        return refs.length ? { ...prev, [fieldId]: refs } : prev;
    }, {} as Dictionary<StoredFileRef[]>);
}

function isExpired(expiry: Nullable<string>, now: number): boolean {
    const time = Date.parse(expiry || '');
    return Number.isNaN(time) || time <= now;
}

export function isFileRefExpired(ref: StoredFileRef, now: number = Date.now()): boolean {
    return isExpired(ref?.expiry, now);
}

export function getValidFileRefs(refs: StoredFileRef[], now: number = Date.now()): StoredFileRef[] {
    return refs.filter((ref) => !isFileRefExpired(ref, now));
}

export function filterFileRefsByField(fileRefs: Nullable<Dictionary<StoredFileRef[]>>, now: number = Date.now()): Dictionary<StoredFileRef[]> {
    if (!fileRefs) {
        return {};
    }
    return Object.keys(fileRefs).reduce((prev, fieldId) => {
        const valid = getValidFileRefs(fileRefs[fieldId] || [], now);
        return valid.length ? { ...prev, [fieldId]: valid } : prev;
    }, {} as Dictionary<StoredFileRef[]>);
}

export function restoreFileItems(refs: StoredFileRef[]): FileUploadItem[] {
    return refs.map((ref, index) => ({
        localId: `restored-${ref.fileId}-${index}`,
        name: ref.filename,
        size: ref.size,
        type: ref.mimeType,
        status: 'complete',
        fileId: ref.fileId,
        expiry: ref.expiry,
        scanState: ref.scanState
    }));
}

export function isActiveItem(item: FileUploadItem): boolean {
    return item.status === 'queued' || item.status === 'uploading';
}

export function hasActiveItems(items: FileUploadItem[]): boolean {
    return items.some(isActiveItem);
}

export function markItemsFailed(items: FileUploadItem[], localIds: string[], message: string): FileUploadItem[] {
    return items.map((item): FileUploadItem => {
        return localIds.indexOf(item.localId) >= 0 ? { ...item, status: 'error', error: message } : item;
    });
}

export function getFileProblems(itemsByField: Dictionary<FileUploadItem[]>, fields: Field[], localizations: FormLocalizations): FileUploadProblem[] {
    return fields.reduce((problems, field) => {
        const errored = (itemsByField[field.id] || []).filter((item) => item.status === 'error');
        if (!errored.length) {
            return problems;
        }
        const uploadFailure = errored.find((item) => !!item.file);
        const fieldProblems = uploadFailure
            ? [{ fieldId: field.id, localId: uploadFailure.localId, message: format(localizations.file.uploadFailed, field.name) }]
            : [];
        errored
            .filter((item) => !item.file)
            .forEach((item) => {
                fieldProblems.push({ fieldId: field.id, localId: item.localId, message: item.error || localizations.file.status.error });
            });
        return [...problems, ...fieldProblems];
    }, [] as FileUploadProblem[]);
}

export function isSameFileValue(current: unknown, next: unknown): boolean {
    return JSON.stringify(current) === JSON.stringify(next);
}

export function getExpiredItems(items: FileUploadItem[], now: number = Date.now()): FileUploadItem[] {
    return items.filter((item) => item.status === 'complete' && isExpired(item.expiry, now));
}
