package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/redshiftserverless"
)

// RedshiftServerlessAPI defines the Redshift Serverless operations used by the namespace and workgroup resources.
// Defined for dependency injection and test mocking.
type RedshiftServerlessAPI interface {
	ListNamespaces(ctx context.Context, params *redshiftserverless.ListNamespacesInput,
		optFns ...func(*redshiftserverless.Options)) (*redshiftserverless.ListNamespacesOutput, error)
	GetNamespace(ctx context.Context, params *redshiftserverless.GetNamespaceInput,
		optFns ...func(*redshiftserverless.Options)) (*redshiftserverless.GetNamespaceOutput, error)
	UpdateLakehouseConfiguration(ctx context.Context, params *redshiftserverless.UpdateLakehouseConfigurationInput,
		optFns ...func(*redshiftserverless.Options)) (*redshiftserverless.UpdateLakehouseConfigurationOutput, error)
	DeleteNamespace(ctx context.Context, params *redshiftserverless.DeleteNamespaceInput,
		optFns ...func(*redshiftserverless.Options)) (*redshiftserverless.DeleteNamespaceOutput, error)
	ListWorkgroups(ctx context.Context, params *redshiftserverless.ListWorkgroupsInput,
		optFns ...func(*redshiftserverless.Options)) (*redshiftserverless.ListWorkgroupsOutput, error)
	DeleteWorkgroup(ctx context.Context, params *redshiftserverless.DeleteWorkgroupInput,
		optFns ...func(*redshiftserverless.Options)) (*redshiftserverless.DeleteWorkgroupOutput, error)
}
