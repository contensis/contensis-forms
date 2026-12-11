import React, { createContext, PropsWithChildren, useContext, useEffect, useMemo, useState } from 'react';
import { DeepPartial, FormContentType, FormLocalizations, Nullable } from '../models';
import { DEFAULT_LANGUAGE } from '../state/localisations';
import { FileUploadManager, FileUploadProgress, FileUploadProgressSource, IDLE_PROGRESS } from './useFileUploads';

type UploadContextValue = {
    manager: Nullable<FileUploadManager>;
    progress: FileUploadProgressSource;
};

type FormRenderContextProviderProps = {
    language: Nullable<string>;
    headingLevel: Nullable<number>;
    localizations: Nullable<FormLocalizations>;
    uploadManager: Nullable<FileUploadManager>;
    uploadProgress: FileUploadProgressSource;
};

type FormRenderContextProps = {
    language: string;
    headingLevel: number;
    localizations: FormLocalizations;
    upload: UploadContextValue;
};

const DEFAULT_HEADING_LEVEL = 3;

export const DEFAULT_LOCALIZATIONS: FormLocalizations = {
        buttons: {
            next: 'Next', // next
            previous: 'Previous', // previous
            submit: 'Submit' //submit
        },

        load: {
            error: 'Error loading form', // na
            loading: 'Loading...' // na
        },

        error: {
            label: 'Error', // errorLabel
            pageTitle: 'Error', // errorPageTitle
            summaryTitle: 'There is a problem' // errorSummaryTitle
        },

        messages: {
            confirmation: 'Form submitted successfully', // na
            page: 'Page {0} of {1}' // pageHeader
        },

        labels: {
            selectPlaceholder: 'Please select', // na
            required: 'required' // requiredLabel
        },

        dates: {
            day: 'Day', // dateInputDayLabel
            month: 'Month', // dateInputMonthLabel
            year: 'Year', // dateInputYearLabel
            hour: 'Hour', // dateInputHourLabel
            minute: 'Minute', // dateInputMinuteLabel
            period: 'Period' // dateInputPeriodLabel
        },

        validation: {
            dataType: {
                boolean: '{0} is not a boolean', // validationDataTypeBoolean
                dateTime: '{0} is not a date', // validationDataTypeDateTime
                decimal: '{0} is not a number', // validationDataTypeDecimal
                integer: '{0} is not an integer', // // validationDataTypeInteger
                string: '{0} is not a string', // // validationDataTypeString
                stringArray: '{0} is not an array' // validationDataTypeStringArray
            },
            dataFormat: {
                email: '{0} is not a valid email', //validationDataFormatEmail
                phone: '{0} is not a valid telephone number', // validationDataFormatPhone
                time: '{0} is not a valid time', // validationDataFormatTime
                url: '{0} is not a valid URL' // validationDataFormatUrl
            },
            minCount: {
                zero: '{0} requires a minimum of {1} items', // validationMinCountZero
                one: '{0} requires a minimum of {1} item',  // validationMinCountOne
                two: '{0} requires a minimum of {1} items', // validationMinCountTwo
                few: '{0} requires a minimum of {1} items', // validationMinCountFew
                many: '{0} requires a minimum of {1} items', // validationMinCountMany
                other: '{0} requires a minimum of {1} items' // validationMinCountOther
            },
            maxCount: {
                zero: '{0} requires a maximum of {1} items', // validationMaxCountZero
                one: '{0} requires a maximum of {1} item', // validationMaxCountOne
                two: '{0} requires a maximum of {1} items', // validationMaxCountTwo
                few: '{0} requires a maximum of {1} items', // validationMaxCountFew
                many: '{0} requires a maximum of {1} items', // validationMaxCountMany
                other: '{0} requires a maximum of {1} items' // validationMaxCountOther
            },

            required: '{0} is required', // validationRequired
            allowedValue: '{0} is required', // validationAllowedValue
            allowedValues: '{0} has an invalid value', // validationAllowedValues
            regEx: '{0} has an invalid format', // validationRegEx
            pastDateTime: '{0} must be in the past', // validationPastDateTime

            min: '{0} must be minimum of {1}', // validationMin
            max: '{0} must be a maximum of {1}', // validationMax
            minMax: '{0} must be between {1} and {2}', // validationMinMax
            minLength: '{0} must have a minimum length of {1}', // validationMinLength
            maxLength: '{0} must have a maximum length of {1}', // validationMaxLength
            minMaxLength: '{0} must have a length between {1} and {2}', // validationMinMaxLength

            minMaxCount: '{0} requires between {1} and {2} items' // validationMinMaxCount
        },

        characterCount: {
            remaining: {
                zero: 'You have {0} characters remaining', // characterCountRemainingZero
                one: 'You have {0} character remaining', // characterCountRemainingOne
                two: 'You have {0} characters remaining', // characterCountRemainingTwo
                few: 'You have {0} characters remaining', // characterCountRemainingFew
                many: 'You have {0} characters remaining', // characterCountRemainingMany
                other: 'You have {0} characters remaining' // characterCountRemainingOther
            },
            exceeded: {
                zero: 'You have {0} characters too many', // characterCountExceededZero
                one: 'You have {0} character too many', // characterCountExceededOne
                two: 'You have {0} characters too many', // characterCountExceededTwo
                few: 'You have {0} characters too many', // characterCountExceededFew
                many: 'You have {0} characters too many', // characterCountExceededMany
                other: 'You have {0} characters too many' // characterCountExceededOther
            }
        },

        file: {
            status: {
                queued: 'Waiting to upload', // fileStatusQueued
                complete: 'Uploaded', // fileStatusComplete
                expired: 'Expired', // fileStatusExpired
                error: 'Failed to upload' // fileStatusError
            },
            actions: {
                cancel: 'Cancel', // fileActionsCancel
                remove: 'Remove', // fileActionsRemove
                retry: 'Try again' // fileActionsRetry
            },
            uploadFailed: '{0} could not be uploaded', // fileUploadFailed
            progress: {
                percent: '{0}% uploaded', // fileProgressPercent
                label: '{0} upload progress', // fileProgressLabel
                wait: 'Please wait for files to finish uploading before submitting the form' // fileProgressWait
            },
            validation: {
                invalid: '{0} is not a valid attached file', // fileValidationInvalid
                required: 'Select a file to upload', // fileValidationRequired
                allowedFileTypes: '{0} must be a {1} file', // fileValidationAllowedFileTypes
                maxFileSize: '{0} must be no larger than {1}', // fileValidationMaxFileSize
                maxTotalFileSize: 'The combined size of the files for {0} must be no larger than {1}', // fileValidationMaxTotalFileSize
                maxUploadSize: '{0} must be no larger than {1}', // fileValidationMaxUploadSize
                emptyFile: '{0} must not be an empty file', // fileValidationEmptyFile
                expired: 'Files in {0} have expired and must be reattached' // fileValidationExpired
            }
        }
};

const idleProgress: FileUploadProgressSource = {
    subscribe: () => () => {},
    getSnapshot: () => IDLE_PROGRESS
};

export const FormRenderContext = createContext<FormRenderContextProps>({
    language: DEFAULT_LANGUAGE,
    headingLevel: DEFAULT_HEADING_LEVEL,
    localizations: DEFAULT_LOCALIZATIONS,
    upload: { manager: null, progress: idleProgress }
});

export function useUploadContext() {
    return useContext(FormRenderContext).upload;
}

/**
 * Takes one key and subscribes the component to a single upload progress value.
 * This prevents all subscribers re-rendering on every progress tick.
 * To read several values, call it once per key.
 */
export function useUploadProgress<K extends keyof FileUploadProgress>(key: K) {
    const { progress } = useUploadContext();
    const [value, setValue] = useState(() => progress.getSnapshot()[key]);
    useEffect(() => {
        const update = () => setValue(progress.getSnapshot()[key]);
        update();
        return progress.subscribe(update);
    }, [progress, key]);
    return value;
}

function deepMergeLocalisations<T>(source: T, partial: DeepPartial<T>) {
    Object.keys(partial || {}).forEach((key) => {
        const value = (partial as any)[key];
        if (typeof value === 'string' && value !== '') {
            source = { ...source, [key]: value };
        } else if (value !== null && typeof value === 'object') {
            source = {
                ...source,
                [key]: deepMergeLocalisations((source as any)[key], value)
            };
        }
    });
    return source;
}

export function mergeLocalizations(localizationsOverrides: Nullable<DeepPartial<FormLocalizations>>, form: Nullable<FormContentType>) {
    let localizations = JSON.parse(JSON.stringify(DEFAULT_LOCALIZATIONS));
    if (form?.properties?.localizations) {
        const l = form.properties.localizations;
        localizations = deepMergeLocalisations(localizations, {
            buttons: {
                next: l.next,
                previous: l.previous,
                submit: l.submit
            },
            error: {
                label: l.errorLabel,
                pageTitle: l.errorPageTitle,
                summaryTitle: l.errorSummaryTitle
            },
            messages: {
                page: l.pageHeader
            },
            labels: {
                required: l.requiredLabel
            },
            dates: {
                day: l.dateInputDayLabel,
                month: l.dateInputMonthLabel,
                year: l.dateInputYearLabel,
                hour: l.dateInputHourLabel,
                minute: l.dateInputMinuteLabel,
                period: l.dateInputPeriodLabel
            },
            validation: {
                dataType: {
                    boolean: l.validationDataTypeBoolean,
                    dateTime: l.validationDataTypeDateTime,
                    decimal: l.validationDataTypeDecimal,
                    integer: l.validationDataTypeInteger,
                    string: l.validationDataTypeString,
                    stringArray: l.validationDataTypeStringArray
                },
                dataFormat: {
                    email: l.validationDataFormatEmail,
                    phone: l.validationDataFormatPhone,
                    time: l.validationDataFormatTime,
                    url: l.validationDataFormatUrl
                },
                minCount: {
                    zero: l.validationMinCountZero,
                    one: l.validationMinCountOne,
                    two: l.validationMinCountTwo,
                    few: l.validationMinCountFew,
                    many: l.validationMinCountMany,
                    other: l.validationMinCountOther
                },
                maxCount: {
                    zero: l.validationMaxCountZero,
                    one: l.validationMaxCountOne,
                    two: l.validationMaxCountTwo,
                    few: l.validationMaxCountFew,
                    many: l.validationMaxCountMany,
                    other: l.validationMaxCountOther
                },
                required: l.validationRequired,
                allowedValue: l.validationAllowedValue,
                allowedValues: l.validationAllowedValues,
                regEx: l.validationRegEx,
                pastDateTime: l.validationPastDateTime,
                min: l.validationMin,
                max: l.validationMax,
                minMax: l.validationMinMax,
                minLength: l.validationMinLength,
                maxLength: l.validationMaxLength,
                minMaxLength: l.validationMinMaxLength,
                minMaxCount: l.validationMinMaxCount
            },
            file: {
                status: {
                    queued: l.fileStatusQueued,
                    complete: l.fileStatusComplete,
                    expired: l.fileStatusExpired,
                    error: l.fileStatusError
                },
                actions: {
                    cancel: l.fileActionsCancel,
                    remove: l.fileActionsRemove,
                    retry: l.fileActionsRetry
                },
                uploadFailed: l.fileUploadFailed,
                progress: {
                    percent: l.fileProgressPercent,
                    label: l.fileProgressLabel,
                    wait: l.fileProgressWait
                },
                validation: {
                    invalid: l.fileValidationInvalid,
                    required: l.fileValidationRequired,
                    allowedFileTypes: l.fileValidationAllowedFileTypes,
                    maxFileSize: l.fileValidationMaxFileSize,
                    maxTotalFileSize: l.fileValidationMaxTotalFileSize,
                    maxUploadSize: l.fileValidationMaxUploadSize,
                    emptyFile: l.fileValidationEmptyFile,
                    expired: l.fileValidationExpired
                }
            },
            characterCount: {
                remaining: {
                    zero: l.characterCountRemainingZero,
                    one: l.characterCountRemainingOne,
                    two: l.characterCountRemainingTwo,
                    few: l.characterCountRemainingFew,
                    many: l.characterCountRemainingMany,
                    other: l.characterCountRemainingOther
                },
                exceeded: {
                    zero: l.characterCountExceededZero,
                    one: l.characterCountExceededOne,
                    two: l.characterCountExceededTwo,
                    few: l.characterCountExceededFew,
                    many: l.characterCountExceededMany,
                    other: l.characterCountExceededOther
                }
            }
        });
    }
    if (localizationsOverrides) {
        localizations = deepMergeLocalisations(localizations, localizationsOverrides);
    }
    return localizations;
}

export function FormRenderContextProvider({ language, headingLevel, localizations, uploadManager, uploadProgress, children }: PropsWithChildren<FormRenderContextProviderProps>) {
    const value = useMemo(
        () => ({
            language: language || DEFAULT_LANGUAGE,
            headingLevel: headingLevel || DEFAULT_HEADING_LEVEL,
            localizations: localizations || DEFAULT_LOCALIZATIONS,
            upload: { manager: uploadManager, progress: uploadProgress }
        }),
        [language, headingLevel, localizations, uploadManager, uploadProgress]
    );
    return <FormRenderContext.Provider value={value}>{children}</FormRenderContext.Provider>;
}
