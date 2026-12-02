import { Dictionary, Field, FormContentType, FormLocalizations, FormPage, Nullable, ValidationError } from '../models';
import { Fields } from './fields';
import { Progress } from './progress';
import { Validation } from './validation';

function getInputValue(form: FormContentType, value: Dictionary<unknown>) {
    return Fields.reduceFields(form, (field) => Fields.getInputValue(field, value?.[field.id]));
}

function validate(form: FormContentType, value: Dictionary<unknown>, localizations: FormLocalizations) {
    return validateFields(form.fields, value, form.language, localizations);
}

function validateFields(fields: Field[], value: Dictionary<unknown>, language: string, localizations: FormLocalizations) {
    return fields.reduce((prev, field) => {
        return { ...prev, [field.id]: Validation.validate(value?.[field.id], language, field, localizations) };
    }, {} as Dictionary<Nullable<Dictionary<ValidationError>>>);
}

function getPages(form: Nullable<FormContentType>): FormPage[] {
    if (!form) {
        return [];
    }
    if (form?.properties?.mode === 'survey') {
        return form.fields.map((field, index) => {
            const { id, name, description } = field;
            return {
                pageNo: index + 1,
                id,
                title: name,
                description,
                fields: [field]
            };
        });
    } else if (!form.groups) {
        return [
            {
                pageNo: 1,
                id: 'page1',
                title: '',
                description: null,
                fields: form.fields
            }
        ];
    } else {
        return form.groups.map((group, index) => {
            const { id, name, description } = group;
            return {
                pageNo: index + 1,
                id,
                title: name,
                description,
                fields: (form?.fields || []).filter((field) => field.groupId === id)
            };
        });
    }
}

function getInitialValue(form: FormContentType, localizations: FormLocalizations) {
    const query = Progress.loadQuery();
    const { originallyStartedAt, value, fileRefs } = Progress.load(form) || {};
    return {
        initialValue: Fields.reduceFields(form, (field) => Fields.getInitialValue(field, form.language, query?.[field.id], value?.[field.id], localizations)),
        originallyStartedAt,
        fileRefs
    };
}

function pageHasErrors(page: FormPage, errors: Dictionary<Nullable<Dictionary<ValidationError>>>, isIgnored?: (field: Field) => boolean) {
    return !!page && !!page.fields.some((field) => !!errors?.[field.id] && !isIgnored?.(field));
}

export const Form = {
    getInputValue,
    getPages,
    getInitialValue,
    pageHasErrors,
    validate,
    validateFields
};
