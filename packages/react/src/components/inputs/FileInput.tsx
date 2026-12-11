import React, { ChangeEvent, useContext, useEffect, useMemo, useRef } from 'react';
import { FileUploadItem, FormLocalizations, Nullable } from '../../models';
import { format } from '../../state';
import { formatFileSize, getAccept, getFileItems, isMultipleFileField } from '../../state/files';
import { FormRenderContext, useUploadContext, useUploadProgress } from '../FormRenderContext';
import { FormInputProps } from '../models';
import { attr, inputAttrs } from '../utils';

type PendingFocus = { action: 'remove' | 'retry'; localId: string } | 'input';

function getPercentage(item: FileUploadItem, percentages: Record<string, number>): number {
    if (item.status === 'complete') {
        return 100;
    }
    if (item.status === 'uploading') {
        return percentages[item.localId] ?? 0;
    }
    return 0;
}

function getStatusText(item: FileUploadItem, percentages: Record<string, number>, localizations: FormLocalizations): string {
    if (item.status === 'expired') {
        return localizations.file.status.expired;
    }
    if (item.status === 'error') {
        return item.error || localizations.file.status.error;
    }
    if (item.status === 'uploading') {
        return format(localizations.file.progress.percent, getPercentage(item, percentages));
    }
    if (item.status === 'queued') {
        return localizations.file.status.queued;
    }
    return localizations.file.status.complete;
}

export function FileInput({ inputValue, field, onFocus, onBlur, ...attrs }: FormInputProps) {
    const { localizations } = useContext(FormRenderContext);
    const { manager } = useUploadContext();
    const percentages = useUploadProgress('percentages');
    const items = useMemo(() => getFileItems(inputValue), [inputValue]);
    const multiple = isMultipleFileField(field);
    const accept = getAccept(field.validations?.allowedFileTypes?.types);
    const listRef = useRef<HTMLUListElement>(null);
    const pendingFocusRef = useRef<Nullable<PendingFocus>>(null);

    useEffect(() => {
        const pending = pendingFocusRef.current;
        if (!pending) {
            return;
        }
        pendingFocusRef.current = null;
        if (pending === 'input') {
            attrs.inputRef?.current?.focus();
            return;
        }
        const selector = `[data-file-action="${pending.action}"][data-file-id="${pending.localId}"]`;
        const target = listRef.current?.querySelector<HTMLButtonElement>(selector);
        if (target) {
            target.focus();
        } else {
            attrs.inputRef?.current?.focus();
        }
    }, [items]);

    const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(event.target.files || []);
        event.target.value = '';
        if (manager && files.length) {
            manager.start(field, files);
        }
    };

    const focusAfterRemoval = (localId: string): PendingFocus => {
        const index = items.findIndex((item) => item.localId === localId);
        const next = items[index + 1] || items[index - 1];
        return next ? { action: 'remove', localId: next.localId } : 'input';
    };

    const onRemove = (item: FileUploadItem) => {
        pendingFocusRef.current = focusAfterRemoval(item.localId);
        manager?.remove(field.id, item.localId);
    };

    const onRetry = (item: FileUploadItem) => {
        pendingFocusRef.current = { action: 'remove', localId: item.localId };
        manager?.retry(field.id, item.localId);
    };

    return (
        <div className="form-file-input-wrapper">
            <input
                type="file"
                {...inputAttrs(attrs, 'file', {})}
                accept={accept}
                multiple={multiple}
                onChange={onInputChange}
                onFocus={onFocus}
                onBlur={onBlur}
            />
            {items.length ? (
                <ul className="form-file-list" ref={listRef}>
                    {items.map((item) => {
                        const percentage = getPercentage(item, percentages);
                        const statusText = getStatusText(item, percentages, localizations);
                        const failed = item.status === 'error';
                        const expired = item.status === 'expired';
                        const flagged = failed || expired;
                        const active = item.status === 'queued' || item.status === 'uploading';
                        const canRetry = flagged && !!item.file;
                        const action = active ? localizations.file.actions.cancel : localizations.file.actions.remove;
                        return (
                            <li key={item.localId} className={attr('form-file-item', { 'form-file-item-has-error': flagged })}>
                                <div className="form-file-row form-file-row-top">
                                    <span className="form-file-name">{item.name}</span>{' '}
                                    <span className="form-file-size">{formatFileSize(item.size)}</span>
                                </div>
                                <div className="form-file-row form-file-row-status">
                                    <span className={attr('form-file-status', { 'form-file-status-error': flagged })}>{statusText}</span>
                                    <span className="form-file-actions">
                                        {canRetry ? (
                                            <button
                                                type="button"
                                                className="form-file-retry"
                                                data-file-action="retry"
                                                data-file-id={item.localId}
                                                aria-label={`${localizations.file.actions.retry} ${item.name}`}
                                                onClick={() => onRetry(item)}
                                            >
                                                {localizations.file.actions.retry}
                                            </button>
                                        ) : null}
                                        <button
                                            type="button"
                                            className="form-file-remove"
                                            data-file-action="remove"
                                            data-file-id={item.localId}
                                            aria-label={`${action} ${item.name}`}
                                            onClick={() => onRemove(item)}
                                        >
                                            {action}
                                        </button>
                                    </span>
                                </div>
                                {flagged ? null : (
                                    <progress
                                        className="form-file-progress"
                                        value={percentage}
                                        max={100}
                                        aria-label={format(localizations.file.progress.label, item.name)}
                                    />
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : null}
        </div>
    );
}
