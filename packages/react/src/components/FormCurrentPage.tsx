import React, { MutableRefObject } from 'react';
import { Dictionary, FormPage, Nullable, ValidationError } from '../models';
import { FormFieldContainer } from './FormFieldContainer';
import { FormValidationSummary } from './FormValidationSummary';
import { Description, Heading } from './html';
import { SetFocussed, SetValue } from './models';

type FormCurrentPageProps = {
    currentPage: FormPage;
    formHtmlId: string;
    formValue: Dictionary<unknown>;
    formInputValue: Dictionary<unknown>;
    formErrors: Dictionary<Nullable<Dictionary<ValidationError>>>;
    showErrors: boolean;
    submitWait: boolean;
    blockedAttempts: number;
    inputRefs: Dictionary<MutableRefObject<any>>;
    hasFocus: boolean;
    setValue: SetValue;
    setInputValue: SetValue;
    setFocussed: SetFocussed;
    showTitle: boolean;
    onNavigateToField: (fieldId: string) => void;
};

export function FormCurrentPage({
    currentPage,
    formHtmlId,
    formValue,
    formInputValue,
    formErrors,
    showErrors,
    submitWait,
    blockedAttempts,
    setFocussed,
    setInputValue,
    setValue,
    showTitle,
    inputRefs,
    hasFocus,
    onNavigateToField
}: FormCurrentPageProps) {
    return (
        <div className="form-current-page">
            <div className="form-current-page-header">
                {showTitle && (
                    <Heading level="2" className="form-current-page-title">
                        {currentPage?.title}
                    </Heading>
                )}
                <Description className="form-current-page-description" description={currentPage.description} />
            </div>
            <FormValidationSummary
                currentPage={currentPage}
                showErrors={showErrors}
                submitWait={submitWait}
                blockedAttempts={blockedAttempts}
                formErrors={formErrors}
                onNavigateToField={onNavigateToField}
            />
            <div className="form-fields-container">
                {currentPage?.fields
                    ? currentPage.fields.map((field, index) => (
                          <FormFieldContainer
                              key={field.id}
                              field={field}
                              formHtmlId={formHtmlId}
                              formValue={formValue}
                              formInputValue={formInputValue}
                              formErrors={formErrors}
                              showErrors={showErrors}
                              inputRefs={inputRefs}
                              hasFocus={hasFocus && (index === 0)}
                              setFocussed={setFocussed}
                              setInputValue={setInputValue}
                              setValue={setValue}
                          />
                      ))
                    : null}
            </div>
        </div>
    );
}
