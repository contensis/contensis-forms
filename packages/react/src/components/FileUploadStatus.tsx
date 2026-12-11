import React from 'react';
import { useUploadProgress } from './FormRenderContext';

/** Visually hidden polite status region, mounted with the form so screen readers will announce file uploads starting and finishing in any fileattachment field input on any page. */
export function FileUploadStatus() {
    const { message, id } = useUploadProgress('announcement');
    return (
        <div className="visually-hidden" role="status" aria-live="polite">
            <span key={id}>{message}</span>
        </div>
    );
}
