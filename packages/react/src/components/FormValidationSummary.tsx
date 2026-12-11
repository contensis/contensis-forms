import React, { UIEvent, useContext, useEffect, useRef } from 'react';
import { Dictionary, FormPage, Nullable, ValidationError } from '../models';
import { Errors } from '../state';
import { FormRenderContext, useUploadProgress } from './FormRenderContext';
import { Heading } from './html';

type FormValidationSummaryProps = {
    currentPage: FormPage;
    showErrors: boolean;
    submitWait: boolean;
    blockedAttempts: number;
    formErrors: Dictionary<Nullable<Dictionary<ValidationError>>>;
    onNavigateToField: (fieldId: string) => void;
};

export function FormValidationSummary({ currentPage, showErrors, submitWait, blockedAttempts, formErrors, onNavigateToField }: FormValidationSummaryProps) {
    const errors = getErrors({ currentPage, showErrors, formErrors });
    const fileProblems = useUploadProgress('problems');
    const summaryRef = useRef<HTMLDivElement>(null);
    const { localizations } = useContext(FormRenderContext);

    const onNavigateToError = (e: UIEvent, id: string) => {
        e.preventDefault();
        onNavigateToField(id);
    };

    const onBlur = () => {
        if (summaryRef.current) {
            summaryRef.current.removeAttribute('tabindex');
        }
    };

    // Take focus on every blocked Next or Submit
    useEffect(() => {
        if (blockedAttempts && summaryRef.current) {
            summaryRef.current.setAttribute('tabindex', '-1');
            summaryRef.current.focus();
        }
    }, [blockedAttempts]);

    if (errors.valid && !fileProblems.length && !submitWait) {
        return null;
    }

    const problems = [
        ...errors.errors.map((error, index) => ({ key: `error-${index}`, id: error.id, message: error.message })),
        ...fileProblems.map((problem) => ({ key: `file-${problem.localId}`, id: problem.fieldId, message: problem.message }))
    ];

    return (
        <div className="form-validation-summary" ref={summaryRef} onBlur={onBlur}>
            <div role="alert">
                <Heading level="2" className="form-validation-summary-title">
                    {localizations.error.summaryTitle}
                </Heading>
                <div className="form-validation-summary-body">
                    {problems.length ? (
                        <ul className="form-validation-summary-list">
                            {problems.map((problem) => (
                                <li key={problem.key}>
                                    <a href={`#${problem.id}`} onClick={(e) => onNavigateToError(e, problem.id)}>
                                        {problem.message}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                    {submitWait ? <p className="form-validation-summary-wait">{localizations.file.progress.wait}</p> : null}
                </div>
            </div>
        </div>
    );
}

type ErrorMessage = { id: string; message: string };

type ErrorResult = {
    valid: boolean;
    errors: ErrorMessage[];
};

function getErrors({ currentPage, showErrors, formErrors }: Pick<FormValidationSummaryProps, 'currentPage' | 'showErrors' | 'formErrors'>): ErrorResult {
    if (!showErrors || !formErrors) {
        return {
            valid: true,
            errors: []
        };
    }

    const errors = currentPage.fields
        .map(({ id }) => ({ id, messages: Errors.getErrorMessages(formErrors[id]) }))
        .reduce(
            (prev, { id, messages }) => {
                if (messages?.length) {
                    prev = [...prev, ...(messages?.map((message) => ({ id, message })) || [])];
                }
                return prev;
            },
            [] as { id: string; message: string }[]
        );

    if (!errors?.length) {
        return {
            valid: true,
            errors: []
        };
    }

    return {
        valid: false,
        errors
    };
}
