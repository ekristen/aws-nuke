package resources

import (
	"context"
	"errors"
	"strings"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/redshiftserverless"
	rstypes "github.com/aws/aws-sdk-go-v2/service/redshiftserverless/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

type RedshiftServerlessNamespace struct {
	svc       RedshiftServerlessAPI
	namespace *rstypes.Namespace
}

const RedshiftServerlessNamespaceResource = "RedshiftServerlessNamespace"

const lakehouseRegistrationStatusRegistered = "REGISTERED"

func init() {
	registry.Register(&registry.Registration{
		Name:     RedshiftServerlessNamespaceResource,
		Scope:    nuke.Account,
		Resource: &RedshiftServerlessNamespace{},
		Lister:   &RedshiftServerlessNamespaceLister{},
	})
}

type RedshiftServerlessNamespaceLister struct {
	svc RedshiftServerlessAPI
}

func (l *RedshiftServerlessNamespaceLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	svc := l.svc
	if svc == nil {
		opts := o.(*nuke.ListerOpts)
		svc = redshiftserverless.NewFromConfig(*opts.Config)
	}

	resources := make([]resource.Resource, 0)

	params := &redshiftserverless.ListNamespacesInput{
		MaxResults: aws.Int32(100),
	}

	paginator := redshiftserverless.NewListNamespacesPaginator(svc, params)

	for paginator.HasMorePages() {
		output, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range output.Namespaces {
			resources = append(resources, &RedshiftServerlessNamespace{
				svc:       svc,
				namespace: &output.Namespaces[i],
			})
		}
	}

	return resources, nil
}

func (n *RedshiftServerlessNamespace) Properties() types.Properties {
	properties := types.NewProperties().
		Set("CreationDate", n.namespace.CreationDate).
		Set("NamespaceName", n.namespace.NamespaceName)

	return properties
}

func (n *RedshiftServerlessNamespace) Remove(ctx context.Context) error {
	resp, err := n.svc.GetNamespace(ctx, &redshiftserverless.GetNamespaceInput{
		NamespaceName: n.namespace.NamespaceName,
	})
	if err != nil {
		return err
	}

	// A namespace registered with Lake Formation cannot be deleted until it is deregistered.
	if resp.Namespace != nil &&
		ptr.ToString(resp.Namespace.LakehouseRegistrationStatus) == lakehouseRegistrationStatusRegistered {
		_, err := n.svc.UpdateLakehouseConfiguration(ctx, &redshiftserverless.UpdateLakehouseConfigurationInput{
			NamespaceName:         n.namespace.NamespaceName,
			LakehouseRegistration: rstypes.LakehouseRegistrationDeregister,
		})

		var conflict *rstypes.ConflictException
		if err != nil && !errors.As(err, &conflict) {
			return err
		}

		return liberrors.ErrHoldResource("waiting for lake formation deregistration")
	}

	_, err = n.svc.DeleteNamespace(ctx, &redshiftserverless.DeleteNamespaceInput{
		NamespaceName: n.namespace.NamespaceName,
	})
	if isLakeFormationRegistrationError(err) {
		return liberrors.ErrHoldResource("waiting for lake formation deregistration")
	}

	return err
}

func (n *RedshiftServerlessNamespace) String() string {
	return ptr.ToString(n.namespace.NamespaceName)
}

// isLakeFormationRegistrationError reports whether DeleteNamespace was blocked by lakehouse registration.
func isLakeFormationRegistrationError(err error) bool {
	var validation *rstypes.ValidationException
	if !errors.As(err, &validation) {
		return false
	}

	msg := strings.ToLower(validation.ErrorMessage())

	return strings.Contains(msg, "lakeformation") || strings.Contains(msg, "lakehouse")
}
