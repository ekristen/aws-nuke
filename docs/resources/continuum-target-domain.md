---
generated: true
---

# ContinuumTargetDomain


## Resource

```text
ContinuumTargetDomain
```

## Properties


- `DomainName`: The domain name of the target domain
- `ID`: The ID of the target domain
- `VerificationStatus`: The verification status of the target domain

!!! note - Using Properties
    Properties are what [Filters](../config-filtering.md) are written against in your configuration. You use the property
    names to write filters for what you want to **keep** and omit from the nuke process.

### String Property

The string representation of a resource is generally the value of the Name, ID or ARN field of the resource. Not all
resources support properties. To write a filter against the string representation, simply omit the `property` field in
the filter.

The string value is always what is used in the output of the log format when a resource is identified.

### DependsOn

!!! important - Experimental Feature
    This resource depends on a resource using the experimental feature. This means that the resource will
    only be deleted if all the resources of a particular type are deleted first or reach a terminal state.

- [ContinuumEnvironment](./continuum-environment.md)
- [ContinuumPentest](./continuum-pentest.md)

